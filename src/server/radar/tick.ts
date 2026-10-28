import "server-only";

import moment from "moment-timezone";
import {
  APIFY_TERMINAL_STATUSES,
  abortActorRun,
  getActorRun,
  type ApifyRunStatus,
  APIFY_RUN_STATUSES,
} from "~/server/clients/apify";
import { db } from "~/server/clients/db";
import { advanceScan } from "./advance";
import { RADAR_PUBLISH, RADAR_TIMING } from "./config";
import { requestRadarTick } from "./dispatch";
import {
  finalizeActivityScan,
  finalizeRosterScan,
  reclaimStaleFinalize,
} from "./finalize";
import { runTimeoutSecsFor } from "./plan";
import {
  countUnconfirmedSlack,
  noticeCutoff,
  publishCeoLeadUpdates,
  publishEscalations,
  publishPendingSignals,
  publishScanNotice,
} from "./publish";
import {
  errorMessage,
  hasTime,
  processApifyRun,
  reconcileStart,
  runPurposeOf,
  startPendingRuns,
  type Deadline,
} from "./runs";
import { isQualityRecheckActive } from "./quality";
import {
  qualityRearmDelaySec,
  runQualityMaintenance,
} from "./quality-maintenance";
import { isRadarConfigured, radarCatchUpAllowed } from "./runtime";
import { reapStaleScans, startActivityScan, startRosterScan } from "./scan";
import {
  activitySlot,
  activitySlotCronAt,
  isScanDay,
  legacyActivitySlotKeys,
  rosterSlot,
} from "./scan-slots";
import { syncRadarToHydra } from "./hydra-sync";
import { getRadarSettings, scanDaysOf } from "./settings";
import { ACTIVE_SCAN_STATUSES, type TickSource } from "./types";

// The tick: idempotent reconcile / backstop / publish pass
// (docs/competitor-radar.md 1.3). Runs on every cron hit, after every
// webhook, from Sync now and from self-dispatch; every step claims its own
// rows, so overlapping ticks are safe. Each step checks the deadline.

export type TickReport = {
  reapedScans: string[];
  startedScans: string[];
  startedRuns: number;
  polledRuns: number;
  processedRuns: number;
  failedRuns: number;
  reclaimedFinalize: number;
  leasesRecovered: number;
  published: number;
  publishPaused: boolean;
  qualityChecked: number;
  qualityContinued: boolean;
  hydraSynced: number;
  hydraSyncContinued: boolean;
  rearmed: boolean;
  elapsedMs: number;
};

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

function minutesAgo(now: Date, minutes: number): Date {
  return new Date(now.getTime() - minutes * MINUTE_MS);
}

function apifyStatusOf(value: string | null): ApifyRunStatus | null {
  return APIFY_RUN_STATUSES.find((s) => s === value) ?? null;
}

async function step(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (error) {
    console.error(
      `[radar] tick step ${name} failed: ${errorMessage(error instanceof Error ? error : null)}`,
    );
  }
}

// ---- lease recovery (section 3.9) ----

export async function recoverExpiredLeases(now: Date): Promise<{
  signals: number;
  escalations: number;
  ceoLeads: number;
  notices: number;
  actions: number;
  unknown: number;
}> {
  const cutoff = minutesAgo(now, RADAR_PUBLISH.leaseMinutes);

  // Signals: a claim without a sending marker was provably never sent.
  const signals = await db.radarSignal.updateMany({
    where: {
      publishClaimToken: { startsWith: "pub_" },
      publishSendingAt: null,
      publishedAt: null,
      publishClaimedAt: { lt: cutoff },
    },
    data: { publishClaimToken: null, publishClaimedAt: null },
  });
  const unknown = await countUnconfirmedSlack(now);
  if (unknown > 0) {
    console.warn(
      `[radar] ${unknown} signals may not have reached Slack (unknown outcome)`,
    );
  }

  // Escalations: never sent → cleared; send began → treated as delivered.
  const neverSent = await db.radarCompany.updateMany({
    where: {
      alertClaimToken: { not: null },
      alertSendingAt: null,
      alertClaimedAt: { lt: cutoff },
    },
    data: {
      alertPendingTier: null,
      alertClaimToken: null,
      alertClaimedAt: null,
    },
  });
  let escalations = neverSent.count;
  const sending = await db.radarCompany.findMany({
    where: {
      alertClaimToken: { not: null },
      alertSendingAt: { not: null },
      alertClaimedAt: { lt: cutoff },
    },
    select: {
      id: true,
      alertClaimToken: true,
      alertPendingTier: true,
      alertSendingAt: true,
    },
  });
  for (const c of sending) {
    const res = await db.radarCompany.updateMany({
      where: { id: c.id, alertClaimToken: c.alertClaimToken },
      data: {
        alertedTier: c.alertPendingTier,
        alertedAt: c.alertSendingAt,
        alertPendingTier: null,
        alertClaimToken: null,
        alertClaimedAt: null,
        alertSendingAt: null,
      },
    });
    if (res.count === 1) {
      escalations += 1;
      console.warn(`[radar] escalation delivery unknown company=${c.id}`);
    }
  }

  // CEO lead updates: same rule as escalations.
  const leadNeverSent = await db.radarCeoLead.updateMany({
    where: {
      announceClaimToken: { not: null },
      announceSendingAt: null,
      announceClaimedAt: { lt: cutoff },
    },
    data: {
      announcePendingStatus: null,
      announceClaimToken: null,
      announceClaimedAt: null,
    },
  });
  let ceoLeads = leadNeverSent.count;
  const leadsSending = await db.radarCeoLead.findMany({
    where: {
      announceClaimToken: { not: null },
      announceSendingAt: { not: null },
      announceClaimedAt: { lt: cutoff },
    },
    select: { id: true, announceClaimToken: true, announcePendingStatus: true },
  });
  for (const l of leadsSending) {
    const res = await db.radarCeoLead.updateMany({
      where: { id: l.id, announceClaimToken: l.announceClaimToken },
      data: {
        announcedStatus: l.announcePendingStatus,
        announcePendingStatus: null,
        announceClaimToken: null,
        announceClaimedAt: null,
        announceSendingAt: null,
      },
    });
    if (res.count === 1) {
      ceoLeads += 1;
      console.warn(`[radar] CEO lead update delivery unknown lead=${l.id}`);
    }
  }

  // Notices: release, or count the in-flight part as sent (at most once).
  const noticeReleased = await db.radarScan.updateMany({
    where: {
      noticeClaimToken: { not: null },
      noticeSendingAt: null,
      noticeClaimedAt: { lt: cutoff },
    },
    data: { noticeClaimToken: null, noticeClaimedAt: null },
  });
  let notices = noticeReleased.count;
  const inFlight = await db.radarScan.findMany({
    where: {
      noticeClaimToken: { not: null },
      noticeSendingAt: { not: null },
      noticeClaimedAt: { lt: cutoff },
    },
    select: { id: true, noticeClaimToken: true },
  });
  for (const s of inFlight) {
    const res = await db.radarScan.updateMany({
      where: { id: s.id, noticeClaimToken: s.noticeClaimToken },
      data: {
        noticeParts: { increment: 1 },
        noticeSendingAt: null,
        noticeClaimToken: null,
        noticeClaimedAt: null,
      },
    });
    if (res.count === 1) {
      notices += 1;
      console.warn(`[radar] scan notice part delivery unknown scan=${s.id}`);
    }
  }

  // Actions (Slack shares, Gmail drafts) whose sending function died after
  // the claim: never marked as sending -> provably not sent, back to
  // approved so the user can send again; marked -> the outcome is unknown and
  // is never retried automatically. Either way the row stops spinning.
  const actionsReleased = await db.radarAction.updateMany({
    where: { status: "sending", sendingAt: null, claimedAt: { lt: cutoff } },
    data: {
      status: "approved",
      claimToken: null,
      claimedAt: null,
      error: "released: the send never started",
    },
  });
  const actionsUnknown = await db.radarAction.updateMany({
    where: {
      status: "sending",
      sendingAt: { not: null },
      claimedAt: { lt: cutoff },
    },
    data: { status: "unknown", error: "unknown: the send was interrupted" },
  });
  if (actionsUnknown.count > 0) {
    console.warn(
      `[radar] ${actionsUnknown.count} actions may not have been sent (unknown outcome)`,
    );
  }

  return {
    signals: signals.count,
    escalations,
    ceoLeads,
    notices,
    actions: actionsReleased.count + actionsUnknown.count,
    unknown,
  };
}

// ---- catch-up (production, cron/qstash ticks only) ----

async function catchUp(
  now: Date,
  report: TickReport,
  o: Deadline,
): Promise<void> {
  // Activity: only on a scan day (PT), once per PT date (the day's slot, or
  // a legacy am/pm slot from the old twice-a-day schedule), 75 min to 6 h
  // after the 14:00 UTC cron.
  const cronAt = activitySlotCronAt(now).getTime();
  const sinceCron = now.getTime() - cronAt;
  if (
    sinceCron >= RADAR_TIMING.catchUpAfterMin * MINUTE_MS &&
    sinceCron <= RADAR_TIMING.catchUpWithinHours * HOUR_MS &&
    isScanDay(now, scanDaysOf(await getRadarSettings()))
  ) {
    const slot = activitySlot(now);
    const existing = await db.radarScan.findFirst({
      where: {
        slotKey: { in: [slot.slotKey, ...legacyActivitySlotKeys(now)] },
      },
      select: { id: true },
    });
    if (!existing) {
      const started = await startActivityScan({ trigger: "catchup", now });
      if (started.status === "started") {
        console.warn(`[radar] catch-up activity scan for ${slot.slotKey}`);
        report.startedScans.push(started.scanId);
        report.startedRuns += (
          await startPendingRuns(started.scanId, o)
        ).started;
      }
    }
  }

  // Roster: Monday after 07:15 PT, once per ISO week.
  const pt = moment.tz(now, RADAR_TIMING.timeZone);
  const minutesIntoDay = pt.hour() * 60 + pt.minute();
  if (pt.isoWeekday() === 1 && minutesIntoDay >= 7 * 60 + 15) {
    const slot = rosterSlot(now);
    const existing = await db.radarScan.findUnique({
      where: { slotKey: slot.slotKey },
      select: { id: true },
    });
    if (!existing) {
      const started = await startRosterScan({ trigger: "catchup", now });
      if (started.status === "started") {
        console.warn(`[radar] catch-up roster scan for ${slot.slotKey}`);
        report.startedScans.push(started.scanId);
        report.startedRuns += (
          await startPendingRuns(started.scanId, o)
        ).started;
      }
    }
  }
}

// ---- polling ----

async function pollRuns(
  now: Date,
  o: Deadline & { pollAll: boolean },
  report: TickReport,
): Promise<void> {
  const rows = await db.radarApifyRun.findMany({
    where: {
      status: { in: ["starting", "running"] },
      apifyRunId: { not: null },
      startedAt: { lte: minutesAgo(now, RADAR_TIMING.runPollAfterMin) },
      ...(o.pollAll
        ? {}
        : {
            OR: [
              { lastPolledAt: null },
              {
                lastPolledAt: {
                  lt: minutesAgo(now, RADAR_TIMING.runPollEveryMin),
                },
              },
            ],
          }),
    },
    orderBy: { startedAt: "asc" },
    select: {
      id: true,
      apifyRunId: true,
      apifyStatus: true,
      purpose: true,
      startedAt: true,
    },
  });
  for (const row of rows) {
    if (!hasTime(o) || !row.apifyRunId) break;
    const known = apifyStatusOf(row.apifyStatus);
    let status: ApifyRunStatus | null = known;
    if (!known || !APIFY_TERMINAL_STATUSES.has(known)) {
      const run = await getActorRun(row.apifyRunId);
      report.polledRuns += 1;
      status = run.status;
      await db.radarApifyRun.updateMany({
        where: { id: row.id, status: { in: ["starting", "running"] } },
        data: { apifyStatus: run.status, lastPolledAt: now },
      });
    }
    if (status && APIFY_TERMINAL_STATUSES.has(status)) {
      const outcome = await processApifyRun(row.id, {
        source: "tick",
        deadlineAt: o.deadlineAt,
      });
      if (outcome === "processed") report.processedRuns += 1;
      if (outcome === "failed") report.failedRuns += 1;
      continue;
    }
    // Past its hard deadline: abort; the next poll ingests what it produced.
    const purpose = runPurposeOf(row.purpose);
    const timeoutMs =
      (purpose ? runTimeoutSecsFor(purpose) : 3600) * 1000 +
      RADAR_TIMING.runHardDeadlineGraceMin * MINUTE_MS;
    if (row.startedAt && now.getTime() - row.startedAt.getTime() > timeoutMs) {
      console.warn(`[radar] run ${row.id} past its hard deadline: aborting`);
      await abortActorRun(row.apifyRunId);
      await db.radarApifyRun.updateMany({
        where: { id: row.id, status: { in: ["starting", "running"] } },
        data: { apifyStatus: "ABORTING", lastPolledAt: null },
      });
    }
  }
}

// ---- the tick ----

export async function runRadarTick(
  o: Deadline & {
    source: TickSource;
    now?: Date;
    pollAll?: boolean;
    depth?: number;
  },
): Promise<TickReport> {
  const started = Date.now();
  const now = o.now ?? new Date();
  const pollAll = !!o.pollAll;
  const report: TickReport = {
    reapedScans: [],
    startedScans: [],
    startedRuns: 0,
    polledRuns: 0,
    processedRuns: 0,
    failedRuns: 0,
    reclaimedFinalize: 0,
    leasesRecovered: 0,
    published: 0,
    publishPaused: false,
    qualityChecked: 0,
    qualityContinued: false,
    hydraSynced: 0,
    hydraSyncContinued: false,
    rearmed: false,
    elapsedMs: 0,
  };
  const configured = isRadarConfigured();

  // 1. Reap stale scans.
  if (configured && hasTime(o)) {
    await step("reap", async () => {
      report.reapedScans = await reapStaleScans(now);
    });
  }

  // 2. Catch-up for a missed Vercel cron (production, cron/qstash only).
  if (
    configured &&
    hasTime(o) &&
    (o.source === "cron" || o.source === "qstash") &&
    !pollAll &&
    radarCatchUpAllowed()
  ) {
    await step("catchup", () => catchUp(now, report, o));
  }

  // 3. Start pending rows (crashed starter, 429 retry, enrichment plans).
  if (configured && hasTime(o)) {
    await step("start", async () => {
      const pending = await db.radarApifyRun.findMany({
        where: { status: "pending" },
        distinct: ["scanId"],
        select: { scanId: true },
      });
      for (const { scanId } of pending) {
        if (!hasTime(o)) break;
        report.startedRuns += (await startPendingRuns(scanId, o)).started;
      }
    });
  }

  // 4. Poll runs whose webhook may be lost (or webhooks are off).
  if (configured && hasTime(o)) {
    await step("poll", () => pollRuns(now, { ...o, pollAll }, report));
  }

  // 5. Reconcile starts whose outcome is unknown.
  if (configured && hasTime(o)) {
    await step("reconcile", async () => {
      const rows = await db.radarApifyRun.findMany({
        where: {
          status: "starting",
          apifyRunId: null,
          lockedAt: {
            lt: minutesAgo(now, RADAR_TIMING.startReconcileAfterMin),
          },
        },
        select: { id: true },
      });
      for (const row of rows) {
        if (!hasTime(o)) break;
        await reconcileStart(row.id, now);
      }
    });
  }

  // 6. Reclaim stale processing claims (resume at processedOffset).
  if (configured && hasTime(o)) {
    await step("stale-processing", async () => {
      const rows = await db.radarApifyRun.findMany({
        where: {
          status: "processing",
          lockedAt: { lt: minutesAgo(now, RADAR_TIMING.processingStaleMin) },
        },
        select: { id: true },
      });
      for (const row of rows) {
        if (!hasTime(o)) break;
        const outcome = await processApifyRun(row.id, {
          source: "tick",
          deadlineAt: o.deadlineAt,
        });
        if (outcome === "processed") report.processedRuns += 1;
        if (outcome === "failed") report.failedRuns += 1;
      }
    });
  }

  // 7. Advance every active scan (a starting scan only once it is stale).
  if (hasTime(o)) {
    await step("advance", async () => {
      const scans = await db.radarScan.findMany({
        where: {
          OR: [
            { status: { in: ["running", "enriching"] } },
            {
              status: "starting",
              startedAt: {
                lt: minutesAgo(now, RADAR_TIMING.startingScanStaleMin),
              },
            },
          ],
        },
        select: { id: true },
      });
      for (const scan of scans) {
        if (!hasTime(o)) break;
        await advanceScan(scan.id, o);
      }
    });
  }

  // 8. Reclaim stale finalizers.
  if (hasTime(o)) {
    await step("stale-finalize", async () => {
      const scans = await db.radarScan.findMany({
        where: {
          status: "finalizing",
          OR: [
            { lockedAt: null },
            {
              lockedAt: { lt: minutesAgo(now, RADAR_TIMING.finalizeStaleMin) },
            },
          ],
        },
        select: { id: true, kind: true },
      });
      for (const scan of scans) {
        if (!hasTime(o)) break;
        const token = await reclaimStaleFinalize(scan.id, now);
        if (!token) continue;
        report.reclaimedFinalize += 1;
        if (scan.kind === "roster") await finalizeRosterScan(scan.id, token, o);
        else await finalizeActivityScan(scan.id, token, o);
      }
    });
  }

  // 9. Lease recovery.
  if (hasTime(o)) {
    await step("leases", async () => {
      const r = await recoverExpiredLeases(now);
      report.leasesRecovered =
        r.signals + r.escalations + r.ceoLeads + r.notices + r.actions;
    });
  }

  // 9b. Signal quality (4.9): retry unjudged rows, run "Re-check signals",
  //     then refresh CEO leads, tiers and the publish stamp when verdicts
  //     changed. Continues in a fresh invocation when it ran out of time.
  if (hasTime(o)) {
    await step("quality", async () => {
      const q = await runQualityMaintenance({ now, deadline: o });
      report.qualityChecked = q.pass?.checked ?? 0;
      if (q.remaining) {
        report.qualityContinued = await requestRadarTick({
          delaySec: 0,
          reason: "quality",
          depth: o.depth,
        });
      }
    });
  }

  // 10. Publish (only with a sender): escalations, CEO leads, digest,
  //     notices.
  if (hasTime(o)) {
    await step("publish", async () => {
      const settings = await getRadarSettings();
      if (!settings.slackSenderUserId) {
        report.publishPaused = true;
        return;
      }
      const esc = await publishEscalations({ now, deadlineAt: o.deadlineAt });
      report.published += esc.published;
      if (esc.released + esc.unknown > 0 || !hasTime(o)) return;
      const leads = await publishCeoLeadUpdates({
        now,
        deadlineAt: o.deadlineAt,
      });
      report.published += leads.published;
      if (leads.released + leads.unknown > 0 || !hasTime(o)) return;
      const digest = await publishPendingSignals({
        now,
        deadlineAt: o.deadlineAt,
      });
      report.published += digest.published;
      if (digest.released + digest.unknown > 0) return;
      const scans = await db.radarScan.findMany({
        where: {
          noticeSentAt: null,
          noticeClaimToken: null,
          status: { notIn: [...ACTIVE_SCAN_STATUSES] },
          completedAt: { gte: noticeCutoff(now) },
        },
        orderBy: { completedAt: "asc" },
        select: { id: true },
      });
      for (const scan of scans) {
        if (!hasTime(o)) break;
        const outcome = await publishScanNotice(scan.id, o);
        if (outcome === "partial") break; // a send failed: stop for this run
      }
    });
  }

  // 10b. Mirror what changed into HydraDB (docs/competitor-radar.md 10) so
  //      the team's agents can search the dataset. Continues in a fresh
  //      invocation when it ran out of time.
  if (hasTime(o)) {
    await step("hydra-sync", async () => {
      const r = await syncRadarToHydra({ now, deadlineAt: o.deadlineAt });
      report.hydraSynced = r.ingested;
      if (r.remaining && r.skipped === null && r.error === null) {
        report.hydraSyncContinued = await requestRadarTick({
          delaySec: 0,
          reason: "hydra-sync",
          depth: o.depth,
        });
      }
    });
  }

  // 11. Re-arm (QStash only; otherwise the next trigger continues).
  await step("rearm", async () => {
    const [active, waiting, settings] = await Promise.all([
      db.radarScan.count({
        where: { status: { in: [...ACTIVE_SCAN_STATUSES] } },
      }),
      db.radarApifyRun.count({
        where: {
          status: { in: ["pending", "starting", "running", "processing"] },
        },
      }),
      getRadarSettings(),
    ]);
    const recheck = isQualityRecheckActive(settings) ? 1 : 0;
    if (active + waiting + recheck > 0) {
      report.rearmed = await requestRadarTick({
        delaySec: RADAR_TIMING.tickRearmSec,
        reason: "rearm",
        depth: o.depth,
      });
      return;
    }
    // Unjudged signals (judge failed, paused or backing off): come back when
    // the next retry is due instead of waiting for the daily scan.
    const delaySec = await qualityRearmDelaySec(new Date());
    if (delaySec !== null) {
      report.rearmed = await requestRadarTick({
        delaySec,
        reason: "quality-retry",
        depth: o.depth,
      });
    }
  });

  report.elapsedMs = Date.now() - started;
  return report;
}
