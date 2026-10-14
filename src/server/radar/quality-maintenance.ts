import "server-only";

import { db } from "~/server/clients/db";
import { finalizeCeoLeads } from "./ceo-leads";
import { RADAR_QUALITY, RADAR_TIMING } from "./config";
import {
  isQualityRecheckActive,
  judgeSpendUsd,
  pendingQualityWhere,
  runQualityStage,
  stampNewlyCounted,
  type QualityPassResult,
} from "./quality";
import type { JudgeModel } from "./quality-judge";
import { getQualityJudgeModel } from "./quality-model";
import type { Deadline } from "./runs";
import { getRadarSettings } from "./settings";
import { recomputeTiers } from "./tiering";
import { ACTIVE_SCAN_STATUSES, COUNTED_SIGNAL_WHERE } from "./types";

// Signal quality outside a finalize (docs/competitor-radar.md 4.9): the
// tick's quality step (retry unjudged rows, run "Re-check signals"), the
// re-check request and "Post held signals".

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export type QualityMaintenanceResult = {
  ran: "skipped_finalizing" | "retry" | "recheck" | "nothing";
  pass: QualityPassResult | null;
  recomputed: boolean;
  stamped: number;
  recheckCompleted: boolean;
  // Work is left that another invocation should continue now.
  remaining: boolean;
};

// The latest finalized activity scan's tiersAsOf: tiers recomputed after a
// late verdict keep the dashboard's and Slack's clock.
async function latestTiersAsOf(): Promise<Date | null> {
  const scan = await db.radarScan.findFirst({
    where: { kind: "activity", tiersAsOf: { not: null } },
    orderBy: { tiersAsOf: "desc" },
    select: { tiersAsOf: true },
  });
  return scan?.tiersAsOf ?? null;
}

// After verdicts changed: CEO leads (triggers and corroborations count only
// signal rows), tiers as of the latest asOf, and the publish stamp for rows
// that newly count.
async function applyVerdictChanges(
  now: Date,
  newlyCounted: readonly string[],
): Promise<{ recomputed: boolean; stamped: number }> {
  await finalizeCeoLeads(null, now);
  const asOf = await latestTiersAsOf();
  if (asOf) await recomputeTiers(asOf);
  const stamped = await stampNewlyCounted(newlyCounted, now);
  return { recomputed: asOf !== null, stamped };
}

// The tick's quality step. Skipped while an activity scan is finalizing
// (its finalize judges, refreshes leads and recomputes tiers itself).
export async function runQualityMaintenance(o: {
  now: Date;
  deadline: Deadline;
  model?: JudgeModel | null;
}): Promise<QualityMaintenanceResult> {
  const result: QualityMaintenanceResult = {
    ran: "nothing",
    pass: null,
    recomputed: false,
    stamped: 0,
    recheckCompleted: false,
    remaining: false,
  };
  const active = await db.radarScan.findMany({
    where: { status: { in: [...ACTIVE_SCAN_STATUSES] } },
    select: { id: true, kind: true, status: true },
  });
  if (active.some((s) => s.kind === "activity" && s.status === "finalizing")) {
    return { ...result, ran: "skipped_finalizing" };
  }
  const excludeScanIds = active.map((s) => s.id);
  const settings = await getRadarSettings();
  const recheck = isQualityRecheckActive(settings);
  const requestedAt = settings.qualityRecheckRequestedAt;

  const pass = await runQualityStage({
    now: o.now,
    deadline: o.deadline,
    model: o.model,
    scope:
      recheck && requestedAt
        ? { kind: "recheck", requestedAt, excludeScanIds }
        : { kind: "pending", excludeScanIds },
  });
  result.pass = pass;
  result.ran = recheck ? "recheck" : "retry";

  const recheckDone = recheck && !pass.remaining;
  if (pass.countedChanged > 0 || pass.newlyCounted.length > 0 || recheckDone) {
    const applied = await applyVerdictChanges(o.now, pass.newlyCounted);
    result.recomputed = applied.recomputed;
    result.stamped = applied.stamped;
  }
  if (recheckDone && requestedAt) {
    const res = await db.radarSettings.updateMany({
      where: { id: "singleton", qualityRecheckRequestedAt: requestedAt },
      data: { qualityRecheckCompletedAt: new Date() },
    });
    result.recheckCompleted = res.count === 1;
  }
  // Continue now when the pass ran out of time or hit its call cap; a
  // budget, breaker or missing model waits (qualityRearmDelaySec).
  result.remaining =
    pass.remaining &&
    (pass.judgeStopped === "done" ||
      pass.judgeStopped === "deadline" ||
      pass.judgeStopped === "max_calls");
  return result;
}

// When the tick should come back for unjudged rows (seconds), or null:
// rows are due now (tickRearmSec), or the earliest retry within a day is
// (judge backoff, breaker pause). Never without a model or over budget:
// the daily scan's tick retries those.
export async function qualityRearmDelaySec(now: Date): Promise<number | null> {
  if (!getQualityJudgeModel()) return null;
  if ((await judgeSpendUsd(now)) >= RADAR_QUALITY.maxCostUsdPerScan) {
    return null;
  }
  const settings = await getRadarSettings();
  const paused = settings.qualityJudgePausedUntil;
  const pauseSec =
    paused && paused.getTime() > now.getTime()
      ? Math.ceil((paused.getTime() - now.getTime()) / 1000)
      : 0;
  const due = await db.radarSignal.count({
    where: pendingQualityWhere(now, true),
  });
  if (due > 0) return Math.max(RADAR_TIMING.tickRearmSec, pauseSec);
  const next = await db.radarSignal.findFirst({
    where: {
      status: "ready",
      qualityVerdict: "unjudged",
      qualityRetryAt: {
        gt: now,
        lte: new Date(now.getTime() + 24 * HOUR_MS),
      },
    },
    orderBy: { qualityRetryAt: "asc" },
    select: { qualityRetryAt: true },
  });
  if (!next?.qualityRetryAt) return null;
  return Math.max(
    RADAR_TIMING.tickRearmSec,
    pauseSec,
    Math.ceil((next.qualityRetryAt.getTime() - now.getTime()) / 1000),
  );
}

// "Re-check signals": every stored ready or noise row is judged again
// (rules re-run, LLM verdicts from the cache), then tiers are recomputed.
// Idempotent: pressing it twice re-checks with the same results, and a
// request while one is running changes nothing (alreadyActive: the caller
// does not dispatch another tick).
export async function requestQualityRecheck(a: {
  now: Date;
  email: string;
}): Promise<{ alreadyActive: boolean }> {
  const settings = await getRadarSettings();
  if (isQualityRecheckActive(settings)) return { alreadyActive: true };
  // Optimistic: applies only if nobody requested one since the read.
  const res = await db.radarSettings.updateMany({
    where: {
      id: "singleton",
      qualityRecheckRequestedAt: settings.qualityRecheckRequestedAt,
      qualityRecheckCompletedAt: settings.qualityRecheckCompletedAt,
    },
    data: {
      qualityRecheckRequestedAt: a.now,
      qualityRecheckRequestedBy: a.email,
      qualityRecheckCompletedAt: null,
    },
  });
  return { alreadyActive: res.count === 0 };
}

// Baseline rows judged "signal", never posted, acted on within the
// republish window: held until the owner presses "Post held signals".
export function heldSignalWhere(now: Date) {
  return {
    ...COUNTED_SIGNAL_WHERE,
    isBaseline: true,
    heldReleasedAt: null,
    publishedAt: null,
    publishSendingAt: null,
    publishClaimToken: null,
    actedAt: {
      gt: new Date(now.getTime() - RADAR_QUALITY.republishMaxAgeDays * DAY_MS),
    },
  } as const;
}

export async function countHeldSignals(now: Date): Promise<number> {
  return db.radarSignal.count({ where: heldSignalWhere(now) });
}

// "Post held signals": release the held rows to the normal publisher.
export async function releaseHeldSignals(a: { now: Date }): Promise<number> {
  const res = await db.radarSignal.updateMany({
    where: heldSignalWhere(a.now),
    data: { heldReleasedAt: a.now, publishableAt: a.now },
  });
  await getRadarSettings();
  await db.radarSettings.updateMany({
    where: { id: "singleton" },
    data: { heldSignalsReleasedAt: a.now },
  });
  return res.count;
}

// Settings → Signal quality: the judge, verdict counts, held rows and the
// re-check's progress.
export async function getQualityStatus(now: Date) {
  const settings = await getRadarSettings();
  const model = getQualityJudgeModel();
  const recheckActive = isQualityRecheckActive(settings);
  const requestedAt = settings.qualityRecheckRequestedAt;
  const [signal, unjudged, noise, held, spentUsd, recheckLeft] =
    await Promise.all([
      db.radarSignal.count({ where: COUNTED_SIGNAL_WHERE }),
      db.radarSignal.count({
        where: {
          status: "ready",
          OR: [{ qualityVerdict: null }, { qualityVerdict: "unjudged" }],
        },
      }),
      db.radarSignal.count({
        where: { status: "excluded", excludedReason: { startsWith: "noise_" } },
      }),
      countHeldSignals(now),
      judgeSpendUsd(now),
      recheckActive && requestedAt
        ? db.radarSignal.count({
            where: {
              AND: [
                {
                  OR: [
                    { status: "ready" },
                    {
                      status: "excluded",
                      excludedReason: { startsWith: "noise_" },
                    },
                  ],
                },
                {
                  OR: [
                    { qualityCheckedAt: null },
                    { qualityCheckedAt: { lt: requestedAt } },
                  ],
                },
              ],
            },
          })
        : Promise.resolve(0),
    ]);
  return {
    judge: {
      configured: model !== null,
      modelId: model?.id ?? null,
      houseModelId: RADAR_QUALITY.modelId,
      spentUsd: Math.round(spentUsd * 10_000) / 10_000,
      capUsd: RADAR_QUALITY.maxCostUsdPerScan,
      windowHours: RADAR_QUALITY.costWindowHours,
    },
    counts: { signal, unjudged, noise },
    held,
    heldReleasedAt: settings.heldSignalsReleasedAt,
    recheck: {
      active: recheckActive,
      requestedAt,
      requestedBy: settings.qualityRecheckRequestedBy,
      completedAt: settings.qualityRecheckCompletedAt,
      remaining: recheckLeft,
    },
  };
}
