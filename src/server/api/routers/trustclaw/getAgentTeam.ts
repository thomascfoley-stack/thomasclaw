import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { ensureTeamJobs } from "~/server/agents/jobs";
import {
  recentWeekKeys,
  safeTimezone,
  STANDUP_JOB_KIND,
  WEEKLY_REVIEW_JOB_KIND,
} from "~/server/agents/schedule";
import { scorecardStats } from "~/server/agents/review/scorecard.schema";

const TREND_WEEKS = 6;

// The team at a glance: the standup and weekly review switches, and each
// agent's latest scorecard with its score over recent weeks. Its first load
// schedules the ones that are on once the user has an agent.
export const getAgentTeam = protectedProcedure.query(async ({ ctx }) => {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: ctx.session.user.id },
    select: {
      id: true,
      standupEnabled: true,
      agentReviewEnabled: true,
      standupConversationId: true,
      user: { select: { timezone: true } },
    },
  });
  if (!instance) return null;
  ensureTeamJobs(instance.id);

  const timezone = safeTimezone(instance.user.timezone);
  const weekKeys = recentWeekKeys(new Date(), timezone, TREND_WEEKS);
  const [jobs, agents, cards] = await Promise.all([
    db.cronJob.findMany({
      where: {
        instanceId: instance.id,
        kind: { in: [STANDUP_JOB_KIND, WEEKLY_REVIEW_JOB_KIND] },
      },
      select: {
        id: true,
        kind: true,
        enabled: true,
        nextRunAt: true,
        lastRunAt: true,
        lastError: true,
      },
      orderBy: { id: "asc" },
    }),
    db.conversation.findMany({
      where: {
        instanceId: instance.id,
        isAgent: true,
        deletedAt: null,
        kind: "chat",
        isQuick: false,
        memberIds: { isEmpty: true },
      },
      select: {
        id: true,
        title: true,
        agentRole: true,
        agentColor: true,
        agentShape: true,
      },
      orderBy: [{ title: "asc" }, { id: "asc" }],
    }),
    db.agentScorecard.findMany({
      where: { instanceId: instance.id, weekKey: { gte: weekKeys[0] ?? "" } },
      select: { conversationId: true, weekKey: true, score: true, stats: true },
      orderBy: { weekKey: "desc" },
    }),
  ]);

  const job = (kind: string, fallback: boolean) => {
    const row = jobs.find((j) => j.kind === kind);
    return {
      jobId: row?.id ?? null,
      enabled: row ? row.enabled : fallback,
      nextRunAt: row?.nextRunAt ?? null,
      lastRunAt: row?.lastRunAt ?? null,
      lastError: row?.lastError ?? null,
    };
  };

  return {
    standup: job(STANDUP_JOB_KIND, instance.standupEnabled),
    review: job(WEEKLY_REVIEW_JOB_KIND, instance.agentReviewEnabled),
    roomId: instance.standupConversationId,
    weekKeys,
    agents: agents.map((agent) => {
      const mine = cards.filter((card) => card.conversationId === agent.id);
      const latest = mine[0];
      const stats = latest ? scorecardStats.safeParse(latest.stats) : null;
      return {
        ...agent,
        latest:
          latest && stats?.success
            ? { weekKey: latest.weekKey, score: latest.score, stats: stats.data }
            : null,
        trend: weekKeys.map(
          (week) => mine.find((card) => card.weekKey === week)?.score ?? null,
        ),
      };
    }),
  };
});
