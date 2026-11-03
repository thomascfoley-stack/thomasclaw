import { env } from "~/env";
import { sdrProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { emailDailyCap, linkedinDailyCap, ptDateOf } from "~/server/sdr/caps";
import { SDR_LANE_CONFIG } from "~/server/sdr/config";
import { getReplyModel } from "~/server/sdr/reply-model";
import {
  getSdrScheduleHealth,
  sdrQstashEnabled,
  type ScheduleHealth,
} from "~/server/sdr/schedule";
import { getSdrLanes, getSdrSettings } from "~/server/sdr/settings";
import { nextSlot } from "~/server/sdr/slots";
import { SDR_LANES, type SdrLaneId } from "~/server/sdr/types";

function capFor(lane: SdrLaneId, ptDate: string): number | null {
  if (lane === "email_outbound") return emailDailyCap(ptDate);
  if (lane === "linkedin_outbound") return linkedinDailyCap();
  return null;
}

async function scheduleHealthOrNull(): Promise<ScheduleHealth[] | null> {
  try {
    return await getSdrScheduleHealth();
  } catch {
    return null;
  }
}

// The command center's main view: kill switch and pause state, which keys
// are set (never the keys), the ids, and each lane with its schedule, today's
// enrolments against its cap and its last run.
export const getOverview = sdrProcedure.query(async () => {
  const now = new Date();
  const ptDate = ptDateOf(now);
  const [settings, lanes, enrolToday, lastRuns, schedules] = await Promise.all([
    getSdrSettings(),
    getSdrLanes(),
    db.sdrLedger.groupBy({
      by: ["lane"],
      where: { kind: "enrol", ptDate, status: { not: "failed" } },
      _count: { _all: true },
    }),
    Promise.all(
      SDR_LANES.map((lane) =>
        db.sdrRun.findFirst({
          where: { lane },
          orderBy: { startedAt: "desc" },
          select: {
            id: true,
            status: true,
            mode: true,
            trigger: true,
            startedAt: true,
            finishedAt: true,
            blockedReason: true,
          },
        }),
      ),
    ),
    scheduleHealthOrNull(),
  ]);

  return {
    ptDate,
    paused: settings.paused,
    configured: {
      monacoKey: settings.monacoApiKey !== null,
      monacoKeySetAt: settings.monacoKeySetAt,
      linearKey: settings.linearApiKey !== null,
      linearKeySetAt: settings.linearKeySetAt,
      qstash: sdrQstashEnabled(),
      cronSecret: !!env.CRON_SECRET,
      replyModel: getReplyModel() !== null,
    },
    settings: {
      monacoMcpUrl: settings.monacoMcpUrl,
      monacoUserId: settings.monacoUserId,
      linearProjectId: settings.linearProjectId,
      linearAssigneeEmail: settings.linearAssigneeEmail,
      emailCampaignId: settings.emailCampaignId,
      emailTemplateId: settings.emailTemplateId,
      linkedinCampaignId: settings.linkedinCampaignId,
      reservedCompanies: settings.reservedCompanies,
      updatedByEmail: settings.updatedByEmail,
      updatedAt: settings.updatedAt,
    },
    schedules,
    lanes: SDR_LANES.map((lane, i) => {
      const row = lanes.get(lane);
      const cfg = SDR_LANE_CONFIG[lane];
      return {
        lane,
        label: cfg.label,
        title: cfg.title,
        scheduleLabel: cfg.scheduleLabel,
        cron: cfg.cron,
        monacoTools: [...cfg.monacoTools],
        linearOps: [...cfg.linearOps],
        paused: row?.paused ?? true,
        pausedReason: row?.pausedReason ?? null,
        tokenBudget: row?.tokenBudget ?? 0,
        consecutiveFailures: row?.consecutiveFailures ?? 0,
        running: !!row?.lockedAt,
        lastRunAt: row?.lastRunAt ?? null,
        nextFireAt: nextSlot(lane, now),
        enrolledToday:
          enrolToday.find((r) => r.lane === lane)?._count._all ?? 0,
        capToday: capFor(lane, ptDate),
        lastRun: lastRuns[i] ?? null,
      };
    }),
  };
});
