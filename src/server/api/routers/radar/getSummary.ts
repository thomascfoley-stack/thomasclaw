import { radarProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { apifyBlockedStreak } from "~/server/radar/plan-limit";
import {
  countUnconfirmedSlack,
  countWaitingSignals,
} from "~/server/radar/publish";
import {
  RADAR_NOT_CONFIGURED_MESSAGE,
  isRadarConfigured,
  radarQstashEnabled,
  radarWebhooksEnabled,
} from "~/server/radar/runtime";
import { nextScanLabel, nextScheduledScanAt } from "~/server/radar/scan-slots";
import { getRadarSettings, scanDaysOf } from "~/server/radar/settings";
import {
  ACTIVE_SCAN_STATUSES,
  SCAN_KINDS,
  SCAN_STATUSES,
  SCAN_TRIGGERS,
  TIERS,
} from "~/server/radar/types";
import { getSummaryInput } from "./getSummary.schema";
import {
  TERMINAL_SCAN_STATUSES,
  accountWhere,
  feedSignalWhere,
  formatPtLabel,
  getAsOf,
  member,
  slackStatusOf,
} from "./query-helpers";

// Recent terminal scans read to date an Apify plan-limit streak.
const APIFY_BLOCKED_LOOKBACK = 50;

// Header, KPI tiles, competitor bars and the Slack banner in one query.
// Everything counts back from asOf (the latest finalized scan's tiersAsOf).
export const getSummary = radarProcedure
  .input(getSummaryInput)
  .query(async ({ input }) => {
    const now = new Date();
    const qstash = radarQstashEnabled();
    const apify = isRadarConfigured();

    const [
      asOfResult,
      settings,
      lastScanRow,
      activeScanRow,
      waitingSignals,
      unconfirmed,
      recentScans,
    ] = await Promise.all([
      getAsOf(),
      getRadarSettings(),
      db.radarScan.findFirst({
        where: {
          kind: "activity",
          status: { in: [...TERMINAL_SCAN_STATUSES] },
        },
        orderBy: { startedAt: "desc" },
        select: {
          id: true,
          status: true,
          trigger: true,
          startedAt: true,
          completedAt: true,
          signalsInserted: true,
          signalsPublished: true,
          runsFailed: true,
        },
      }),
      db.radarScan.findFirst({
        where: { status: { in: [...ACTIVE_SCAN_STATUSES] } },
        orderBy: { startedAt: "desc" },
        select: { id: true, kind: true, status: true, startedAt: true },
      }),
      countWaitingSignals(),
      countUnconfirmedSlack(now),
      db.radarScan.findMany({
        where: { status: { in: [...TERMINAL_SCAN_STATUSES] } },
        orderBy: { startedAt: "desc" },
        take: APIFY_BLOCKED_LOOKBACK,
        select: { startedAt: true, error: true },
      }),
    ]);

    const tiers: {
      super: number;
      hot: number;
      warm: number;
      cooled: number | null;
    } = {
      super: 0,
      hot: 0,
      warm: 0,
      cooled: input.window === "all" ? 0 : null,
    };
    let signals = 0;
    const byCompetitor: Array<{
      competitorId: string;
      slug: string;
      name: string;
      signals: number;
      companies: number;
    }> = [];

    const asOf = asOfResult.asOf;
    if (asOfResult.asOf !== null) {
      const signalWhere = feedSignalWhere({
        ...asOfResult,
        window: input.window,
        icpOnly: input.icpOnly,
      });
      const [tierGroups, signalCount, bySignal, byPair, competitors] =
        await Promise.all([
          db.radarCompany.groupBy({
            by: ["tier"],
            where: accountWhere({
              ...asOfResult,
              window: input.window,
              icpOnly: input.icpOnly,
            }),
            _count: { _all: true },
          }),
          db.radarSignal.count({ where: signalWhere }),
          db.radarSignal.groupBy({
            by: ["competitorId"],
            where: signalWhere,
            _count: { _all: true },
          }),
          db.radarSignal.groupBy({
            by: ["competitorId", "companyId"],
            where: signalWhere,
            _count: { _all: true },
          }),
          db.radarCompetitor.findMany({
            select: { id: true, slug: true, name: true },
          }),
        ]);

      for (const g of tierGroups) {
        const tier = member(TIERS, g.tier);
        if (!tier) continue;
        if (tier === "cooled") {
          if (tiers.cooled !== null) tiers.cooled = g._count._all;
        } else {
          tiers[tier] = g._count._all;
        }
      }
      signals = signalCount;

      const companiesByCompetitor = new Map<string, number>();
      for (const p of byPair) {
        if (!p.companyId) continue;
        companiesByCompetitor.set(
          p.competitorId,
          (companiesByCompetitor.get(p.competitorId) ?? 0) + 1,
        );
      }
      const competitorById = new Map(competitors.map((c) => [c.id, c]));
      for (const g of bySignal) {
        const c = competitorById.get(g.competitorId);
        if (!c || g._count._all === 0) continue;
        byCompetitor.push({
          competitorId: c.id,
          slug: c.slug,
          name: c.name,
          signals: g._count._all,
          companies: companiesByCompetitor.get(c.id) ?? 0,
        });
      }
      byCompetitor.sort(
        (a, b) => b.signals - a.signals || a.name.localeCompare(b.name),
      );
    }

    const schedule = { qstash, scanDays: scanDaysOf(settings) };
    return {
      asOf,
      scanId: asOfResult.scanId,
      asOfLabel: asOf ? formatPtLabel(asOf) : null,
      configured: {
        apify,
        webhooks: radarWebhooksEnabled(),
        qstash,
        message: apify ? null : RADAR_NOT_CONFIGURED_MESSAGE,
      },
      lastScan: lastScanRow
        ? {
            id: lastScanRow.id,
            status: member(SCAN_STATUSES, lastScanRow.status) ?? "failed",
            trigger: member(SCAN_TRIGGERS, lastScanRow.trigger) ?? "cron",
            startedAt: lastScanRow.startedAt,
            completedAt: lastScanRow.completedAt,
            signalsInserted: lastScanRow.signalsInserted,
            signalsPublished: lastScanRow.signalsPublished,
            runsFailed: lastScanRow.runsFailed,
          }
        : null,
      activeScan: activeScanRow
        ? {
            id: activeScanRow.id,
            kind: member(SCAN_KINDS, activeScanRow.kind) ?? "activity",
            status: member(SCAN_STATUSES, activeScanRow.status) ?? "running",
            startedAt: activeScanRow.startedAt,
          }
        : null,
      // The latest scans failed because Apify refused to start their runs
      // (plan / monthly usage limit): since = the first scan of that streak.
      apifyBlocked: apifyBlockedStreak(recentScans),
      nextScanAt: nextScheduledScanAt(now, schedule),
      nextScanLabel: nextScanLabel(now, schedule),
      tiers,
      signals,
      byCompetitor,
      slack: {
        status: slackStatusOf(settings),
        senderEmail: settings.slackSenderEmail,
        channelLabel: settings.slackChannelLabel,
        lastError: settings.lastSlackError,
        lastErrorAt: settings.lastSlackErrorAt,
        waitingSignals,
        unconfirmed,
      },
    };
  });
