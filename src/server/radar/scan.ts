import "server-only";

import { abortActorRun } from "~/server/clients/apify";
import { db } from "~/server/clients/db";
import { RADAR_TIMING, SCAN_DAY_LABELS } from "./config";
import { seedCompetitors } from "./competitors";
import {
  finalizeActivityScan,
  finalizeRosterScan,
  forceFinalize,
} from "./finalize";
import {
  effectiveMonitorState,
  planActivityRuns,
  planRosterRuns,
  rosterPlanCostUsd,
  type PlannableRep,
  type PlannedRun,
} from "./plan";
import { createRunRows, errorMessage, isUniqueViolation } from "./runs";
import {
  RADAR_NOT_CONFIGURED_MESSAGE,
  invocationDeadline,
  isRadarConfigured,
} from "./runtime";
import {
  activitySlot,
  isScanDay,
  legacyActivitySlotKeys,
  rosterSlot,
  scanDayOf,
  scanDaysLabel,
} from "./scan-slots";
import {
  getRadarSettings,
  monitoredRolesOf,
  monthToDateUsd,
  scanDaysOf,
} from "./settings";
import {
  ACTIVE_SCAN_STATUSES,
  SIGNAL_KINDS,
  trackedRoleSchema,
  type ScanKind,
  type ScanTrigger,
  type SignalKind,
} from "./types";

// Starting scans (docs/competitor-radar.md 3.2). The scan row and all of its
// run rows are inserted in ONE transaction; the unique slotKey and the
// partial unique "one active scan per kind" index turn every duplicate
// trigger (Vercel cron + QStash, Hobby drift, catch-up, retries) into a
// harmless skip.

export type StartSkipReason =
  | "not_configured"
  | "not_scan_day"
  | "duplicate_slot"
  | "scan_active"
  | "recently_scanned"
  | "too_soon"
  | "no_reps"
  | "budget_exceeded";

export type StartScanResult =
  | { status: "started"; scanId: string; runsPlanned: number }
  | {
      status: "skipped";
      reason: StartSkipReason;
      message: string;
      scanId?: string;
    };

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const AUTOMATIC: readonly ScanTrigger[] = ["cron", "qstash", "catchup"];

const SKIP_MESSAGES: Record<StartSkipReason, string> = {
  not_configured: RADAR_NOT_CONFIGURED_MESSAGE,
  not_scan_day: "skipped: not a scan day",
  duplicate_slot: "A scan for this slot already exists.",
  scan_active: "Another scan is still running.",
  recently_scanned: "A scan ran less than 90 minutes ago.",
  too_soon: "The last scan started less than 30 minutes ago. Try again later.",
  no_reps: "No active reps to monitor. Refresh the roster or add reps first.",
  budget_exceeded: "The monthly Apify budget is spent (Radar Settings).",
};

function skipped(
  reason: StartSkipReason,
  extra?: { message?: string; scanId?: string },
): StartScanResult {
  return {
    status: "skipped",
    reason,
    message: extra?.message ?? SKIP_MESSAGES[reason],
    ...(extra?.scanId ? { scanId: extra.scanId } : {}),
  };
}

// Two-stage reaper: after scanMaxAgeHours abort the live Apify runs (rows
// stay running with lastPolledAt=null, so the poll ingests their partial
// datasets); after scanForceFinalizeHours fail what is left and finalize.
export async function reapStaleScans(now: Date): Promise<string[]> {
  const abortBefore = new Date(
    now.getTime() - RADAR_TIMING.scanMaxAgeHours * HOUR_MS,
  );
  const forceBefore = new Date(
    now.getTime() - RADAR_TIMING.scanForceFinalizeHours * HOUR_MS,
  );
  const stale = await db.radarScan.findMany({
    where: {
      status: { in: [...ACTIVE_SCAN_STATUSES] },
      startedAt: { lt: abortBefore },
    },
    select: { id: true, kind: true, startedAt: true, status: true },
  });
  const reaped: string[] = [];
  for (const scan of stale) {
    if (scan.startedAt < forceBefore) {
      const token = await forceFinalize(scan.id, now);
      if (!token) continue;
      console.warn(
        `[radar] scan ${scan.id} reaped after ${RADAR_TIMING.scanForceFinalizeHours} h`,
      );
      reaped.push(scan.id);
      const o = { deadlineAt: invocationDeadline(Date.now()) };
      try {
        if (scan.kind === "roster") await finalizeRosterScan(scan.id, token, o);
        else await finalizeActivityScan(scan.id, token, o);
      } catch (error) {
        console.error(
          `[radar] reaped scan ${scan.id} finalize failed: ${errorMessage(error instanceof Error ? error : null)}`,
        );
      }
      continue;
    }

    // Stage 1: abort live runs (once), fail rows that never got a run id.
    const runs = await db.radarApifyRun.findMany({
      where: {
        scanId: scan.id,
        status: { in: ["pending", "starting", "running", "processing"] },
      },
      select: { id: true, status: true, apifyRunId: true, apifyStatus: true },
    });
    for (const run of runs) {
      if (!run.apifyRunId) {
        await db.radarApifyRun.updateMany({
          where: {
            id: run.id,
            apifyRunId: null,
            status: { in: ["pending", "starting"] },
          },
          data: {
            status: "failed",
            error: "reaped",
            finishedAt: now,
            lockedAt: null,
          },
        });
        continue;
      }
      if (
        run.apifyStatus === "READY" ||
        run.apifyStatus === "RUNNING" ||
        run.apifyStatus === null
      ) {
        try {
          await abortActorRun(run.apifyRunId);
        } catch (error) {
          console.warn(
            `[radar] abort ${run.apifyRunId} failed: ${errorMessage(error instanceof Error ? error : null)}`,
          );
        }
        await db.radarApifyRun.updateMany({
          where: { id: run.id, status: { in: ["starting", "running"] } },
          data: { apifyStatus: "ABORTING", lastPolledAt: null },
        });
      }
    }
  }
  return reaped;
}

function slotKeyFor(kind: ScanKind, trigger: ScanTrigger, now: Date): string {
  if (trigger === "manual") return `${kind}:manual:${now.toISOString()}`;
  return kind === "activity"
    ? activitySlot(now).slotKey
    : rosterSlot(now).slotKey;
}

// Pre-insert checks shared by both kinds (steps 1-4).
async function preflight(
  kind: ScanKind,
  o: { trigger: ScanTrigger; now: Date; ignoreTooSoon?: boolean },
): Promise<StartScanResult | null> {
  if (!isRadarConfigured()) return skipped("not_configured");
  await reapStaleScans(o.now);

  // A roster scan scoped to a few competitors (one just added, or "Refresh
  // roster" on a row) never makes the weekly full roster skip.
  const latest = await db.radarScan.findFirst({
    where: {
      kind,
      ...(kind === "roster" ? { competitorIds: { isEmpty: true } } : {}),
    },
    orderBy: { startedAt: "desc" },
    select: { id: true, startedAt: true },
  });
  const sinceLatestMs = latest
    ? o.now.getTime() - latest.startedAt.getTime()
    : null;
  if (AUTOMATIC.includes(o.trigger)) {
    if (
      sinceLatestMs !== null &&
      sinceLatestMs < RADAR_TIMING.recentScanSkipMin * MINUTE_MS
    ) {
      return skipped("recently_scanned", { scanId: latest?.id });
    }
  } else if (
    !o.ignoreTooSoon &&
    sinceLatestMs !== null &&
    sinceLatestMs < RADAR_TIMING.manualMinIntervalMin * MINUTE_MS
  ) {
    return skipped("too_soon", { scanId: latest?.id });
  }
  return null;
}

// Inserts the scan row and its run rows in one transaction. P2002 (slotKey or
// the one-active-per-kind index) becomes duplicate_slot / scan_active.
async function insertScan(a: {
  kind: ScanKind;
  trigger: ScanTrigger;
  slotKey: string;
  requestedBy: string | null;
  now: Date;
  runs: readonly PlannedRun[];
  failedWith?: string;
  repsPlanned?: number;
  repsSkipped?: number;
  competitorIds?: readonly string[];
}): Promise<
  { ok: true; scanId: string } | { ok: false; result: StartScanResult }
> {
  try {
    const scanId = await db.$transaction(async (tx) => {
      const scan = await tx.radarScan.create({
        data: {
          kind: a.kind,
          trigger: a.trigger,
          slotKey: a.slotKey,
          requestedBy: a.requestedBy,
          startedAt: a.now,
          statusChangedAt: a.now,
          repsPlanned: a.repsPlanned ?? 0,
          repsSkipped: a.repsSkipped ?? 0,
          competitorIds: [...(a.competitorIds ?? [])],
          ...(a.failedWith
            ? { status: "failed", error: a.failedWith, completedAt: a.now }
            : { status: "starting" }),
        },
        select: { id: true },
      });
      await createRunRows(tx, scan.id, a.runs);
      return scan.id;
    });
    return { ok: true, scanId };
  } catch (error) {
    if (!(error instanceof Error) || !isUniqueViolation(error)) throw error;
    // Do not depend on meta.target (it differs under driver adapters).
    const existing = await db.radarScan.findUnique({
      where: { slotKey: a.slotKey },
      select: { id: true },
    });
    return {
      ok: false,
      result: existing
        ? skipped("duplicate_slot", { scanId: existing.id })
        : skipped("scan_active"),
    };
  }
}

// Scheduled activity scans (cron, QStash, catch-up) run only on the PT
// weekdays in RadarSettings.scanDays, and at most once per PT date. Checked
// before anything is written or any Apify run starts. Manual scans skip this.
async function scheduledActivityGate(
  now: Date,
): Promise<StartScanResult | null> {
  const days = scanDaysOf(await getRadarSettings());
  if (!isScanDay(now, days)) {
    const today = SCAN_DAY_LABELS[scanDayOf(now)].long;
    return skipped("not_scan_day", {
      message: `skipped: not a scan day (${today} in PT; scheduled scans run ${scanDaysLabel(days)}).`,
    });
  }
  // A scan under the old twice-a-day slot keys (deploy day) is today's scan.
  const legacy = await db.radarScan.findFirst({
    where: { slotKey: { in: legacyActivitySlotKeys(now) } },
    select: { id: true },
  });
  if (legacy) return skipped("duplicate_slot", { scanId: legacy.id });
  return null;
}

function parseKind(value: string): SignalKind | null {
  return SIGNAL_KINDS.find((k) => k === value) ?? null;
}

export async function startActivityScan(o: {
  trigger: ScanTrigger;
  requestedBy?: string;
  now?: Date;
}): Promise<StartScanResult> {
  const now = o.now ?? new Date();
  if (!isRadarConfigured()) return skipped("not_configured");
  if (AUTOMATIC.includes(o.trigger)) {
    const gate = await scheduledActivityGate(now);
    if (gate) return gate;
  }
  const pre = await preflight("activity", { trigger: o.trigger, now });
  if (pre) return pre;

  const slotKey = slotKeyFor("activity", o.trigger, now);
  const requestedBy = o.requestedBy ?? null;
  const settings = await getRadarSettings();

  const spent = await monthToDateUsd(now);
  if (spent >= settings.monthlyBudgetUsd) {
    const detail = `Apify spend this month $${spent.toFixed(2)} ≥ budget $${settings.monthlyBudgetUsd.toFixed(2)}`;
    const inserted = await insertScan({
      kind: "activity",
      trigger: o.trigger,
      slotKey,
      requestedBy,
      now,
      runs: [],
      failedWith: `budget_exceeded: ${detail}`,
    });
    if (!inserted.ok) return inserted.result;
    return skipped("budget_exceeded", {
      message: `Radar scan skipped: ${detail}.`,
      scanId: inserted.scanId,
    });
  }

  await seedCompetitors();
  const roles = monitoredRolesOf(settings);
  const activeCompetitors = await db.radarCompetitor.findMany({
    where: { active: true },
    select: { id: true },
  });
  const reps = await db.radarRep.findMany({
    where: {
      status: "active",
      competitorId: { in: activeCompetitors.map((c) => c.id) },
      OR: [{ pinned: true }, { role: { in: roles } }],
    },
    select: {
      id: true,
      linkedinUrl: true,
      role: true,
      pinned: true,
      lastSignalAt: true,
    },
  });
  if (reps.length === 0) {
    const inserted = await insertScan({
      kind: "activity",
      trigger: o.trigger,
      slotKey,
      requestedBy,
      now,
      runs: [],
      failedWith: "no_reps",
    });
    if (!inserted.ok) return inserted.result;
    return skipped("no_reps", { scanId: inserted.scanId });
  }

  const monitors = await db.radarRepMonitor.findMany({
    where: { repId: { in: reps.map((r) => r.id) } },
    select: {
      repId: true,
      kind: true,
      monitoredSince: true,
      lastSuccessAt: true,
    },
  });
  const plannable: PlannableRep[] = reps.map((r) => {
    const role = trackedRoleSchema.safeParse(r.role);
    const own: PlannableRep["monitors"] = {};
    for (const m of monitors) {
      const kind = m.repId === r.id ? parseKind(m.kind) : null;
      if (kind) {
        own[kind] = effectiveMonitorState(
          { monitoredSince: m.monitoredSince, lastSuccessAt: m.lastSuccessAt },
          now,
        );
      }
    }
    return {
      id: r.id,
      linkedinUrl: r.linkedinUrl,
      role: role.success ? role.data : null,
      pinned: r.pinned,
      lastSignalAt: r.lastSignalAt,
      monitors: own,
    };
  });

  const plan = planActivityRuns(plannable, {
    budgetUsd: settings.scanBudgetUsd,
    perProfile: settings.activityMaxItemsPerProfile,
    batchSize: settings.activityBatchSize,
  });
  if (plan.runs.length === 0) {
    const detail = `the scan budget $${settings.scanBudgetUsd.toFixed(2)} does not cover one rep`;
    const inserted = await insertScan({
      kind: "activity",
      trigger: o.trigger,
      slotKey,
      requestedBy,
      now,
      runs: [],
      failedWith: `budget_exceeded: ${detail}`,
    });
    if (!inserted.ok) return inserted.result;
    return skipped("budget_exceeded", {
      message: `Radar scan skipped: ${detail}.`,
      scanId: inserted.scanId,
    });
  }

  const inserted = await insertScan({
    kind: "activity",
    trigger: o.trigger,
    slotKey,
    requestedBy,
    now,
    runs: plan.runs,
    repsPlanned: plan.repsPlanned,
    repsSkipped: plan.repsSkipped,
  });
  if (!inserted.ok) return inserted.result;
  console.warn(
    `[radar] activity scan ${inserted.scanId} started (${o.trigger}): ${plan.runs.length} runs, ${plan.repsPlanned} reps, ~$${plan.estimatedUsd}`,
  );
  return {
    status: "started",
    scanId: inserted.scanId,
    runsPlanned: plan.runs.length,
  };
}

// competitorIds scopes the scan to those competitors (a competitor that was
// just added, or "Refresh roster" on one row): only their reps can be
// re-checked as missing (selectRecheckCandidates), and the 30-minute manual
// spacing is waived because the scan is small. The one-active-per-kind index
// still refuses it while another roster scan runs (scan_active).
export async function startRosterScan(o: {
  trigger: ScanTrigger;
  requestedBy?: string;
  now?: Date;
  competitorIds?: readonly string[];
}): Promise<StartScanResult> {
  const now = o.now ?? new Date();
  const scoped = o.competitorIds !== undefined;
  const pre = await preflight("roster", {
    trigger: o.trigger,
    now,
    ignoreTooSoon: scoped,
  });
  if (pre) return pre;

  const slotKey = slotKeyFor("roster", o.trigger, now);
  const requestedBy = o.requestedBy ?? null;
  const settings = await getRadarSettings();
  const spent = await monthToDateUsd(now);
  if (spent >= settings.monthlyBudgetUsd) {
    const detail = `Apify spend this month $${spent.toFixed(2)} ≥ budget $${settings.monthlyBudgetUsd.toFixed(2)}`;
    const inserted = await insertScan({
      kind: "roster",
      trigger: o.trigger,
      slotKey,
      requestedBy,
      now,
      runs: [],
      failedWith: `budget_exceeded: ${detail}`,
      competitorIds: o.competitorIds,
    });
    if (!inserted.ok) return inserted.result;
    return skipped("budget_exceeded", {
      message: `Roster refresh skipped: ${detail}.`,
      scanId: inserted.scanId,
    });
  }

  await seedCompetitors();
  const competitors = await db.radarCompetitor.findMany({
    where: {
      active: true,
      ...(o.competitorIds ? { id: { in: [...o.competitorIds] } } : {}),
    },
    orderBy: { slug: "asc" },
    select: { id: true, linkedinUrl: true },
  });
  if (competitors.length === 0) {
    return skipped("no_reps", {
      message: scoped
        ? "No active competitor to refresh."
        : "No active competitors to refresh.",
    });
  }
  const runs = planRosterRuns(competitors);
  const planned = rosterPlanCostUsd(runs);
  if (planned > settings.rosterBudgetUsd) {
    const detail = `${competitors.length} competitors need up to $${planned.toFixed(2)}, over the roster budget $${settings.rosterBudgetUsd.toFixed(2)} (Radar Settings)`;
    const inserted = await insertScan({
      kind: "roster",
      trigger: o.trigger,
      slotKey,
      requestedBy,
      now,
      runs: [],
      failedWith: `roster_budget: ${detail}`,
      competitorIds: scoped ? competitors.map((c) => c.id) : [],
    });
    if (!inserted.ok) return inserted.result;
    return skipped("budget_exceeded", {
      message: `Roster refresh skipped: ${detail}.`,
      scanId: inserted.scanId,
    });
  }
  const inserted = await insertScan({
    kind: "roster",
    trigger: o.trigger,
    slotKey,
    requestedBy,
    now,
    runs,
    competitorIds: scoped ? competitors.map((c) => c.id) : [],
  });
  if (!inserted.ok) return inserted.result;
  console.warn(`[radar] roster scan ${inserted.scanId} started (${o.trigger})`);
  return {
    status: "started",
    scanId: inserted.scanId,
    runsPlanned: runs.length,
  };
}
