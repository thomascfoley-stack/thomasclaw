import "server-only";

import { randomUUID } from "node:crypto";
import type { SdrRun, SdrSettings } from "~/generated/prisma/client";
import { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { isSdrEnabled } from "./access";
import { ptDateOf } from "./caps";
import { SDR_LANE_CONFIG, SDR_TIMING } from "./config";
import { errorText, RunReport, type LaneContext } from "./context";
import { resolveLaneSettings } from "./lane-settings";
import { runDailyReport } from "./lanes/daily-report";
import { runEmailOutbound } from "./lanes/email-outbound";
import { runLinkedinOutbound } from "./lanes/linkedin-outbound";
import { runReplyWatch } from "./lanes/reply-watch";
import { createLinearClient, type LinearClient } from "./linear";
import { createMonacoClient } from "./monaco";
import { deriveRunStatus, nextFailureStreak } from "./outcome";
import { TokenBudget, TokenBudgetExceeded } from "./reply";
import { getReplyModel } from "./reply-model";
import {
  decryptSdrKeys,
  getSdrLanes,
  getSdrSettings,
  isLanePaused,
  runSettingsOf,
} from "./settings";
import { dbStore } from "./store-db";
import { linearCaller, openMonaco } from "./transport";
import type {
  SdrLaneId,
  SdrRunMode,
  SdrRunStatus,
  SdrRunTrigger,
} from "./types";

// One lane run: kill switch and pauses, the lane lock, a run row unique per
// slot, keys, preflight (Monaco identity, Linear reachable), the lane itself
// with its fixed clients, then finalize. The run row's status is derived
// from the report here, so no lane can call a failed or blocked run a
// success.

const LANES: Record<SdrLaneId, (ctx: LaneContext) => Promise<void>> = {
  email_outbound: runEmailOutbound,
  linkedin_outbound: runLinkedinOutbound,
  reply_watch: runReplyWatch,
  daily_report: runDailyReport,
};

export type SdrRunRequest = {
  lane: SdrLaneId;
  trigger: SdrRunTrigger;
  mode: SdrRunMode;
  slotKey: string;
  limitOverride?: number | null;
  startedByEmail?: string | null;
};

export type SdrRunResult =
  | {
      ran: false;
      reason: "disabled" | "paused" | "lane_busy" | "duplicate_slot";
    }
  | { ran: true; runId: string; status: Exclude<SdrRunStatus, "running"> };

function isUniqueViolation(error: Error | null): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

export async function runSdrLane(req: SdrRunRequest): Promise<SdrRunResult> {
  if (!isSdrEnabled()) return { ran: false, reason: "disabled" };
  const startedMs = Date.now();
  const deadlineAt = startedMs + SDR_TIMING.runBudgetMs;
  const manual = req.trigger === "manual";
  if (!manual && (await isLanePaused(req.lane))) {
    return { ran: false, reason: "paused" };
  }

  const settings = await getSdrSettings();
  const laneRow = (await getSdrLanes()).get(req.lane);
  const now = new Date(startedMs);
  const invocationId = randomUUID();
  const claimed = await db.sdrLane.updateMany({
    where: {
      lane: req.lane,
      OR: [
        { lockedAt: null },
        { lockedAt: { lt: new Date(startedMs - SDR_TIMING.laneLockStaleMs) } },
      ],
    },
    data: { lockedAt: now, lockedBy: invocationId },
  });
  if (claimed.count === 0) return { ran: false, reason: "lane_busy" };

  try {
    let run: SdrRun;
    try {
      run = await db.sdrRun.create({
        data: {
          lane: req.lane,
          slotKey: req.slotKey,
          trigger: req.trigger,
          mode: req.mode,
          limitOverride: req.limitOverride ?? null,
          tokenBudget: laneRow?.tokenBudget ?? 1_200_000,
          startedByEmail: req.startedByEmail ?? null,
          startedAt: now,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error instanceof Error ? error : null)) {
        return { ran: false, reason: "duplicate_slot" };
      }
      throw error;
    }
    const status = await execute(run, settings, req, deadlineAt);
    return { ran: true, runId: run.id, status };
  } finally {
    await db.sdrLane.updateMany({
      where: { lane: req.lane, lockedBy: invocationId },
      data: { lockedAt: null, lockedBy: null },
    });
  }
}

async function execute(
  run: SdrRun,
  settings: SdrSettings,
  req: SdrRunRequest,
  deadlineAt: number,
): Promise<Exclude<SdrRunStatus, "running">> {
  const report = new RunReport();
  const budget = new TokenBudget(run.tokenBudget);
  const cfg = SDR_LANE_CONFIG[req.lane];
  const dryRun = req.mode === "dry_run";
  let close: (() => Promise<void>) | null = null;

  try {
    let keys: ReturnType<typeof decryptSdrKeys>;
    try {
      keys = decryptSdrKeys(settings);
    } catch {
      report.block("keys_unreadable");
      return await finalize(run, report, budget);
    }
    if (!keys.monaco) {
      report.block("monaco_key_missing");
      return await finalize(run, report, budget);
    }
    if (cfg.linearOps.length > 0 && !keys.linear) {
      report.block("linear_key_missing");
      return await finalize(run, report, budget);
    }

    let monacoWire: Awaited<ReturnType<typeof openMonaco>>;
    try {
      monacoWire = await openMonaco({
        url: settings.monacoMcpUrl,
        apiKey: keys.monaco,
      });
    } catch (error) {
      report.block("monaco_unreachable");
      report.line(
        `Monaco: ${errorText(error instanceof Error ? error : null)}`,
      );
      return await finalize(run, report, budget);
    }
    close = monacoWire.close;

    const runSettings = runSettingsOf(settings);
    const monaco = createMonacoClient(monacoWire.caller, {
      lane: req.lane,
      tools: cfg.monacoTools,
      campaignIds:
        req.lane === "email_outbound"
          ? [runSettings.emailCampaignId]
          : req.lane === "linkedin_outbound"
            ? [runSettings.linkedinCampaignId]
            : [],
      sequenceActions: cfg.sequenceActions,
      dryRun,
    });
    const linear: LinearClient = createLinearClient(
      keys.linear
        ? linearCaller(keys.linear)
        : async () => {
            throw new Error("Linear key missing");
          },
      {
        lane: req.lane,
        ops: cfg.linearOps,
        projectId: runSettings.linearProjectId,
        assigneeEmail: runSettings.linearAssigneeEmail,
        dryRun,
      },
    );

    // Preflight: the key must act as the configured Monaco user, and Linear
    // must answer, before anything is read for real.
    try {
      const me = await monaco.getMe();
      if (me.userId !== settings.monacoUserId) {
        report.block("monaco_identity_mismatch");
        return await finalize(run, report, budget);
      }
    } catch (error) {
      report.block("monaco_unreachable");
      report.line(
        `Monaco: ${errorText(error instanceof Error ? error : null)}`,
      );
      return await finalize(run, report, budget);
    }
    if (cfg.linearOps.includes("viewer")) {
      try {
        await linear.viewer();
      } catch (error) {
        report.block("linear_unreachable");
        report.line(
          `Linear: ${errorText(error instanceof Error ? error : null)}`,
        );
        return await finalize(run, report, budget);
      }
    }

    const laneRow = (await getSdrLanes()).get(req.lane);
    const ctx: LaneContext = {
      lane: req.lane,
      runId: run.id,
      mode: req.mode,
      now: run.startedAt,
      ptDate: ptDateOf(run.startedAt),
      settings: runSettings,
      limits: resolveLaneSettings(req.lane, laneRow),
      monaco,
      linear,
      store: dbStore,
      model: req.lane === "reply_watch" ? getReplyModel() : null,
      budget,
      report,
      limitOverride: req.limitOverride ?? null,
      deadlineAt,
      clock: () => Date.now(),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      stillAllowed: async () =>
        isSdrEnabled() &&
        (req.trigger === "manual" || !(await isLanePaused(req.lane))),
    };
    try {
      await LANES[req.lane](ctx);
    } catch (error) {
      if (error instanceof TokenBudgetExceeded) report.block("token_budget");
      else report.error(errorText(error instanceof Error ? error : null));
    }
    return await finalize(run, report, budget);
  } catch (error) {
    report.error(errorText(error instanceof Error ? error : null));
    return await finalize(run, report, budget);
  } finally {
    if (close) await close();
  }
}

async function finalize(
  run: SdrRun,
  report: RunReport,
  budget: TokenBudget,
): Promise<Exclude<SdrRunStatus, "running">> {
  const status = deriveRunStatus(report);
  const finishedAt = new Date();
  await db.sdrRun.updateMany({
    where: { id: run.id, status: "running" },
    data: {
      status,
      blockedReason: status === "blocked" ? report.blockedReason : null,
      error:
        status === "failed" ? report.errors.join("\n").slice(0, 2000) : null,
      counts: report.counts,
      lines:
        status === "blocked" && report.errors.length > 0
          ? [...report.lines, ...report.errors.map((e) => `Error: ${e}`)]
          : report.lines,
      inputTokens: budget.inputTokens,
      outputTokens: budget.outputTokens,
      finishedAt,
    },
  });

  if (run.mode === "live") {
    const lane = await db.sdrLane.findUnique({ where: { lane: run.lane } });
    if (lane) {
      const streak = nextFailureStreak(lane.consecutiveFailures, status);
      const autoPause =
        streak >=
          resolveLaneSettings(run.lane as SdrLaneId, lane).autoPauseAfter &&
        !lane.paused;
      await db.sdrLane.update({
        where: { lane: run.lane },
        data: {
          lastRunAt: finishedAt,
          consecutiveFailures: streak,
          ...(autoPause ? { paused: true, pausedReason: "auto_failures" } : {}),
        },
      });
      if (autoPause) {
        console.warn(
          `[sdr] lane ${run.lane} paused after ${streak} failed runs`,
        );
      }
    }
  }
  if (status !== "succeeded") {
    console.warn(
      `[sdr] run ${run.id} lane=${run.lane} ${status}: ${report.blockedReason ?? report.errors[0] ?? ""}`.slice(
        0,
        400,
      ),
    );
  }
  return status;
}
