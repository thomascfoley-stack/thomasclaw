import "server-only";

import { db } from "~/server/clients/db";
import { finalizeCeoLeads } from "./ceo-leads";
import { RADAR_TIMING } from "./config";
import { requestRadarTick } from "./dispatch";
import { markRepMonitorsSucceeded, resolvePendingSignals } from "./ingest";
import {
  publishCeoLeadUpdates,
  publishEscalations,
  publishPendingSignals,
  publishScanNotice,
} from "./publish";
import { countPlanRefusedRuns, planLimitScanError } from "./plan-limit";
import { runQualityStage } from "./quality";
import { isTruncatedRosterRun } from "./roster-truncation";
import { errorMessage, newToken, type Deadline } from "./runs";
import { recomputeTiers, stampPublishable } from "./tiering";
import {
  ACTIVE_SCAN_STATUSES,
  ACTIVITY_PURPOSES,
  COUNTED_SIGNAL_WHERE,
  PURPOSE_KIND,
  ROSTER_PURPOSES,
  TERMINAL_RUN_STATUSES,
  type ActivityPurpose,
  type ScanStatus,
} from "./types";

// Finalizing (docs/competitor-radar.md 3.7 and 3.12). Every step is
// idempotent; only the holder of the scan's lockedBy token can write the
// terminal status. Publishing happens after the status write, in a fresh
// self-dispatched tick (inline only when the dispatch fails).

const MINUTE_MS = 60_000;

function activityPurposeOf(purpose: string): ActivityPurpose | null {
  return ACTIVITY_PURPOSES.find((p) => p === purpose) ?? null;
}

// Apify refused some runs at start (plan / monthly usage limit): the scan
// says so in its own error; nothing else about the scan changes.
function planLimitErrorData(
  runs: ReadonlyArray<{
    status: string;
    error: string | null;
    apifyRunId: string | null;
  }>,
): { error?: string } {
  const refused = countPlanRefusedRuns(runs);
  return refused > 0 ? { error: planLimitScanError(refused) } : {};
}

function terminalStatusFor(
  primary: ReadonlyArray<{ status: string }>,
  all: ReadonlyArray<{ status: string }>,
): ScanStatus {
  if (!primary.some((r) => r.status === "processed")) return "failed";
  return all.some((r) => r.status === "failed") ? "partial" : "completed";
}

async function publishAfterFinalize(
  scanId: string,
  o: Deadline,
): Promise<void> {
  const dispatched = await requestRadarTick({
    delaySec: 0,
    reason: `finalize:${scanId}`,
  });
  if (dispatched) return;
  try {
    const now = new Date();
    // Same order and stop-on-failure rule as the tick's publish step.
    const esc = await publishEscalations({ now, ...o });
    if (esc.released + esc.unknown > 0) return;
    const leads = await publishCeoLeadUpdates({ now, ...o });
    if (leads.released + leads.unknown > 0) return;
    const digest = await publishPendingSignals({ now, ...o });
    if (digest.released + digest.unknown > 0) return;
    await publishScanNotice(scanId, o);
  } catch (error) {
    console.error(
      `[radar] inline publish after finalize ${scanId} failed: ${errorMessage(error instanceof Error ? error : null)}`,
    );
  }
}

export async function finalizeActivityScan(
  scanId: string,
  lockToken: string,
  o: Deadline,
): Promise<void> {
  const scan = await db.radarScan.findUnique({
    where: { id: scanId },
    select: { id: true, startedAt: true, lockedBy: true, status: true },
  });
  if (scan?.status !== "finalizing" || scan.lockedBy !== lockToken) return;

  // 1. Late enrichment resolves pending signals; then signal quality
  //    (4.9) judges every new ready row: only "signal" rows count toward
  //    CEO leads, tiers, alerts and Slack. Rows the judge cannot decide in
  //    time stay unjudged and are retried by the tick.
  await resolvePendingSignals({ now: new Date() });
  try {
    await runQualityStage({
      now: new Date(),
      deadline: o,
      scope: { kind: "pending" },
    });
  } catch (error) {
    console.error(
      `[radar] finalize ${scanId}: quality stage failed, rows stay unjudged: ${errorMessage(error instanceof Error ? error : null)}`,
    );
  }

  // 2. Baseline/freshness per (rep, kind), from runs that SUCCEEDED only.
  const runs = await db.radarApifyRun.findMany({
    where: { scanId },
    select: {
      purpose: true,
      status: true,
      apifyStatus: true,
      repIds: true,
      error: true,
      apifyRunId: true,
    },
  });
  for (const run of runs) {
    const purpose = activityPurposeOf(run.purpose);
    if (
      !purpose ||
      run.status !== "processed" ||
      run.apifyStatus !== "SUCCEEDED"
    ) {
      continue;
    }
    await markRepMonitorsSucceeded({
      repIds: run.repIds,
      kind: PURPOSE_KIND[purpose],
      at: scan.startedAt,
    });
  }

  // 3-4. One clock for CEO leads, tiers, the feed cut-off and Slack. CEO
  //      leads first: a corroborated lead is what makes a company Super.
  const asOf = new Date();
  await finalizeCeoLeads(scanId, asOf);
  await recomputeTiers(asOf);
  await stampPublishable(asOf);
  const [signalsReady, signalsExcluded] = await Promise.all([
    db.radarSignal.count({
      where: { firstSeenScanId: scanId, ...COUNTED_SIGNAL_WHERE },
    }),
    db.radarSignal.count({
      where: { firstSeenScanId: scanId, status: "excluded" },
    }),
  ]);

  // 5. Terminal status, fenced by the lock token.
  const activityRuns = runs.filter(
    (r) => activityPurposeOf(r.purpose) !== null,
  );
  const status = terminalStatusFor(activityRuns, runs);
  const done = await db.radarScan.updateMany({
    where: { id: scanId, status: "finalizing", lockedBy: lockToken },
    data: {
      status,
      statusChangedAt: new Date(),
      tiersAsOf: asOf,
      completedAt: new Date(),
      lockedBy: null,
      lockedAt: null,
      runsTotal: runs.length,
      runsFailed: runs.filter((r) => r.status === "failed").length,
      signalsReady,
      signalsExcluded,
      ...planLimitErrorData(runs),
    },
  });
  if (done.count !== 1) {
    console.warn(
      `[radar] finalize ${scanId}: lock token is stale, not completing`,
    );
    return;
  }
  console.warn(`[radar] activity scan ${scanId} finalized: ${status}`);

  // 6. Publish in a fresh invocation.
  await publishAfterFinalize(scanId, o);
}

export async function finalizeRosterScan(
  scanId: string,
  lockToken: string,
  o: Deadline,
): Promise<void> {
  const scan = await db.radarScan.findUnique({
    where: { id: scanId },
    select: { id: true, lockedBy: true, status: true, competitorIds: true },
  });
  if (scan?.status !== "finalizing" || scan.lockedBy !== lockToken) return;

  const [runs, events] = await Promise.all([
    db.radarApifyRun.findMany({
      where: { scanId },
      select: { purpose: true, status: true, error: true, apifyRunId: true },
    }),
    db.radarRepEvent.findMany({
      where: { scanId },
      select: { type: true },
    }),
  ]);
  const rosterPurposes: readonly string[] = ROSTER_PURPOSES;
  const rosterRuns = runs.filter((r) => rosterPurposes.includes(r.purpose));
  const terminal = terminalStatusFor(rosterRuns, runs);
  // A truncated roster run (Apify free-plan cap) succeeded, but the roster
  // it loaded is incomplete: the scan is partial, never "completed".
  const status =
    terminal === "completed" && rosterRuns.some(isTruncatedRosterRun)
      ? "partial"
      : terminal;
  const count = (type: string) => events.filter((e) => e.type === type).length;

  const done = await db.radarScan.updateMany({
    where: { id: scanId, status: "finalizing", lockedBy: lockToken },
    data: {
      status,
      statusChangedAt: new Date(),
      completedAt: new Date(),
      lockedBy: null,
      lockedAt: null,
      runsTotal: runs.length,
      runsFailed: runs.filter((r) => r.status === "failed").length,
      repsJoined: count("joined"),
      repsDeparted: count("departed"),
      repsOutOfScope: count("out_of_scope"),
      ...planLimitErrorData(runs),
    },
  });
  if (done.count !== 1) {
    console.warn(
      `[radar] finalize ${scanId}: lock token is stale, not completing`,
    );
    return;
  }
  console.warn(`[radar] roster scan ${scanId} finalized: ${status}`);
  // Only competitors whose roster runs all loaded have a fresh roster
  // (Settings shows it per row); one with a failed run keeps its stamp.
  const loaded = await db.radarApifyRun.findMany({
    where: { scanId, purpose: { in: [...ROSTER_PURPOSES] } },
    select: { competitorId: true, status: true },
  });
  const failedIds = new Set(
    loaded.flatMap((r) =>
      r.status !== "processed" && r.competitorId ? [r.competitorId] : [],
    ),
  );
  const freshIds = [
    ...new Set(
      loaded.flatMap((r) =>
        r.status === "processed" &&
        r.competitorId &&
        !failedIds.has(r.competitorId)
          ? [r.competitorId]
          : [],
      ),
    ),
  ];
  if (freshIds.length > 0) {
    await db.radarCompetitor.updateMany({
      where: { id: { in: freshIds } },
      data: { rosterRefreshedAt: new Date() },
    });
  }
  await publishAfterFinalize(scanId, o);
}

// A finalizer that crashed leaves the scan "finalizing" with an old lock.
export async function reclaimStaleFinalize(
  scanId: string,
  now: Date,
): Promise<string | null> {
  const token = newToken("fin_");
  const res = await db.radarScan.updateMany({
    where: {
      id: scanId,
      status: "finalizing",
      OR: [
        { lockedAt: null },
        {
          lockedAt: {
            lt: new Date(
              now.getTime() - RADAR_TIMING.finalizeStaleMin * MINUTE_MS,
            ),
          },
        },
      ],
    },
    data: { lockedBy: token, lockedAt: now },
  });
  return res.count === 1 ? token : null;
}

// Reaper stage 2: every non-terminal run fails as "reaped" and the scan is
// forced to finalizing under a new token (the caller finalizes it).
export async function forceFinalize(
  scanId: string,
  now: Date,
): Promise<string | null> {
  await db.radarApifyRun.updateMany({
    where: { scanId, status: { notIn: [...TERMINAL_RUN_STATUSES] } },
    data: {
      status: "failed",
      error: "reaped",
      finishedAt: now,
      lockedBy: null,
      lockedAt: null,
    },
  });
  const token = newToken("fin_");
  const res = await db.radarScan.updateMany({
    where: { id: scanId, status: { in: [...ACTIVE_SCAN_STATUSES] } },
    data: {
      status: "finalizing",
      statusChangedAt: now,
      lockedBy: token,
      lockedAt: now,
    },
  });
  return res.count === 1 ? token : null;
}
