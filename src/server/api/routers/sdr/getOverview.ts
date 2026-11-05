import { env } from "~/env";
import { sdrProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { ptDateOf } from "~/server/sdr/caps";
import { SDR_LANE_CONFIG, SDR_LIMITS } from "~/server/sdr/config";
import { describeCron, parseCron } from "~/server/sdr/cron-schedule";
import {
  dailyCapFor,
  laneDefaults,
  resolveEmailRamp,
  resolveLaneSettings,
} from "~/server/sdr/lane-settings";
import { getReplyModel } from "~/server/sdr/reply-model";
import {
  getSdrScheduleHealth,
  sdrQstashEnabled,
  type ScheduleHealth,
} from "~/server/sdr/schedule";
import { getSdrLanes, getSdrSettings } from "~/server/sdr/settings";
import { nextSlot } from "~/server/sdr/slots";
import { SDR_LANES, type JsonValue } from "~/server/sdr/types";

async function scheduleHealthOrNull(): Promise<ScheduleHealth[] | null> {
  try {
    return await getSdrScheduleHealth();
  } catch {
    return null;
  }
}

// The command center's main view: kill switch and pause state, which keys
// are set (never the keys), the ids, and each lane with its schedule, its
// settings (stored and effective), today's enrolments against its cap and
// its last run.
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
  const ramp = resolveEmailRamp(settings.emailRamp as JsonValue | null);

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
      emailCampaignName: settings.emailCampaignName,
      emailTemplateId: settings.emailTemplateId,
      linkedinCampaignId: settings.linkedinCampaignId,
      linkedinCampaignName: settings.linkedinCampaignName,
      reservedCompanies: settings.reservedCompanies,
      competitorCompanies: settings.competitorCompanies,
      emailRamp: ramp,
      emailRampIsDefault: settings.emailRamp === null,
      updatedByEmail: settings.updatedByEmail,
      updatedAt: settings.updatedAt,
    },
    limits: SDR_LIMITS,
    schedules,
    lanes: SDR_LANES.map((lane, i) => {
      const row = lanes.get(lane);
      const cfg = SDR_LANE_CONFIG[lane];
      const effective = resolveLaneSettings(lane, row);
      const defaults = laneDefaults(lane);
      return {
        lane,
        label: cfg.label,
        title: cfg.title,
        cron: effective.cron,
        scheduleLabel: describeCron(effective.cron),
        schedule: parseCron(effective.cron),
        monacoTools: [...cfg.monacoTools],
        linearOps: [...cfg.linearOps],
        paused: row?.paused ?? true,
        pausedReason: row?.pausedReason ?? null,
        tokenBudget: row?.tokenBudget ?? 0,
        consecutiveFailures: row?.consecutiveFailures ?? 0,
        running: !!row?.lockedAt,
        lastRunAt: row?.lastRunAt ?? null,
        nextFireAt: nextSlot(effective, now),
        enrolledToday:
          enrolToday.find((r) => r.lane === lane)?._count._all ?? 0,
        capToday: dailyCapFor(lane, effective, ramp, ptDate),
        lastRun: lastRuns[i] ?? null,
        // What is stored (null = default) and what the lane runs with.
        stored: {
          cron: row?.cron ?? null,
          catchUpMinutes: row?.catchUpMinutes ?? null,
          perRun: row?.perRun ?? null,
          perDay: row?.perDay ?? null,
          cooldownDays: row?.cooldownDays ?? null,
          maxScreened: row?.maxScreened ?? null,
          lookbackDays: row?.lookbackDays ?? null,
          autoPauseAfter: row?.autoPauseAfter ?? null,
          titlesPrimary: row?.titlesPrimary ?? [],
          titlesSecondary: row?.titlesSecondary ?? [],
        },
        effective: {
          ...effective,
          titlesPrimary: [...effective.titlesPrimary],
          titlesSecondary: [...effective.titlesSecondary],
        },
        defaults: {
          ...defaults,
          titlesPrimary: [...defaults.titlesPrimary],
          titlesSecondary: [...defaults.titlesSecondary],
        },
        campaign:
          lane === "email_outbound"
            ? { id: settings.emailCampaignId, name: settings.emailCampaignName }
            : lane === "linkedin_outbound"
              ? {
                  id: settings.linkedinCampaignId,
                  name: settings.linkedinCampaignName,
                }
              : null,
      };
    }),
  };
});
