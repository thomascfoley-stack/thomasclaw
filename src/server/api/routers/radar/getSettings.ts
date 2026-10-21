import { radarProcedure } from "~/server/api/trpc";
import { env } from "~/env";
import { checkSlackConnection } from "~/server/clients/radar-slack";
import { db } from "~/server/clients/db";
import { isHydraConfigured } from "~/server/clients/hydradb";
import {
  countUnconfirmedSlack,
  countWaitingSignals,
} from "~/server/radar/publish";
import {
  isRadarConfigured,
  radarBaseUrl,
  radarQstashEnabled,
  radarWebhooksEnabled,
} from "~/server/radar/runtime";
import {
  getRadarScheduleHealth,
  type RadarScheduleHealth,
} from "~/server/radar/schedules";
import { nextScanLabel, nextScheduledScanAt } from "~/server/radar/scan-slots";
import { getRadarSettings, scanDaysOf } from "~/server/radar/settings";
import {
  RADAR_VERCEL_CRONS,
  monthStartPt,
  settingsView,
} from "./query-helpers";

const STALE_LOOKBACK_MS = 30 * 86_400_000;

async function scheduleHealthOrNull(): Promise<RadarScheduleHealth[] | null> {
  try {
    return await getRadarScheduleHealth();
  } catch (error) {
    // QStash being unreachable must not break the settings page;
    // configured.qstash still tells the UI QStash is on.
    console.warn(
      `[radar] schedule health unavailable: ${error instanceof Error ? error.message : "non-Error thrown"}`,
    );
    return null;
  }
}

// Settings view: tunables, the Slack sender (and the caller's own Slack
// connection), scheduling health and the next scheduled scan, configuration
// flags and month-to-date Apify spend.
export const getSettings = radarProcedure.query(async ({ ctx }) => {
  const now = new Date();
  const [
    row,
    myConnection,
    waitingSignals,
    unconfirmed,
    skippedStale30d,
    qstashHealth,
    spend,
  ] = await Promise.all([
    getRadarSettings(),
    checkSlackConnection(ctx.session.user.id),
    countWaitingSignals(),
    countUnconfirmedSlack(now),
    db.radarSignal.count({
      where: {
        publishClaimToken: "skipped:stale",
        publishClaimedAt: { gte: new Date(now.getTime() - STALE_LOOKBACK_MS) },
      },
    }),
    scheduleHealthOrNull(),
    db.radarScan.aggregate({
      where: { startedAt: { gte: monthStartPt(now) } },
      _sum: { costUsd: true },
    }),
  ]);

  const qstash = radarQstashEnabled();
  const schedule = { qstash, scanDays: scanDaysOf(row) };

  return {
    settings: settingsView(row),
    slack: {
      senderEmail: row.slackSenderEmail,
      senderIsMe:
        row.slackSenderUserId !== null &&
        row.slackSenderUserId === ctx.session.user.id,
      senderSetAt: row.slackSenderSetAt,
      myConnection,
      lastOkAt: row.lastSlackOkAt,
      lastError: row.lastSlackError,
      lastErrorAt: row.lastSlackErrorAt,
      waitingSignals,
      unconfirmed,
      skippedStale30d,
    },
    scheduling: {
      vercelCrons: [...RADAR_VERCEL_CRONS],
      qstash: qstashHealth,
      nextScanAt: nextScheduledScanAt(now, schedule),
      nextScanLabel: nextScanLabel(now, schedule),
    },
    configured: {
      apify: isRadarConfigured(),
      webhookSecret: !!env.RADAR_APIFY_WEBHOOK_SECRET,
      webhooks: radarWebhooksEnabled(),
      baseUrl: radarBaseUrl(),
      qstash,
    },
    monthToDateUsd: Math.round((spend._sum.costUsd ?? 0) * 100) / 100,
    hydra: {
      configured: isHydraConfigured(),
      syncedAt: row.hydraSyncedAt,
      syncing: row.hydraSyncLockedAt !== null,
      lastError: row.hydraSyncError,
      lastErrorAt: row.hydraSyncErrorAt,
    },
  };
});
