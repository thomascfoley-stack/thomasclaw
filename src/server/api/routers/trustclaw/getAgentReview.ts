import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  recentWeekKeys,
  safeTimezone,
  WEEKLY_REVIEW_JOB_KIND,
} from "~/server/agents/schedule";
import { applyEdit } from "~/server/agents/review/proposals";
import { diffLines, foldUnchanged } from "~/server/agents/review/diff";
import {
  agentReview,
  scorecardStats,
} from "~/server/agents/review/scorecard.schema";
import { getAgentReviewInput } from "./getAgentReview.schema";

const TREND_WEEKS = 8;
const DECIDED_SHOWN = 5;

// One agent's weekly review for its Work panel: the latest scorecard, its
// trend, and the instruction edits it proposed, each as a diff against the
// current instructions (null when the edit no longer applies).
export const getAgentReview = protectedProcedure
  .input(getAgentReviewInput)
  .query(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: {
        id: true,
        agentReviewEnabled: true,
        user: { select: { timezone: true } },
      },
    });
    const agent = instance
      ? await db.conversation.findFirst({
          where: {
            id: input.conversationId,
            instanceId: instance.id,
            deletedAt: null,
          },
          select: { id: true, agentInstructions: true },
        })
      : null;
    if (!instance || !agent) {
      return {
        weeklyReviewOn: false,
        latest: null,
        trend: [],
        proposals: [],
        decided: [],
      };
    }

    const weekKeys = recentWeekKeys(
      new Date(),
      safeTimezone(instance.user.timezone),
      TREND_WEEKS,
    );
    const [job, cards, pending, decided] = await Promise.all([
      db.cronJob.findFirst({
        where: { instanceId: instance.id, kind: WEEKLY_REVIEW_JOB_KIND },
        orderBy: { id: "asc" },
        select: { enabled: true },
      }),
      db.agentScorecard.findMany({
        where: { conversationId: agent.id },
        orderBy: { weekKey: "desc" },
        take: TREND_WEEKS,
        select: {
          weekKey: true,
          periodStart: true,
          periodEnd: true,
          score: true,
          stats: true,
          review: true,
          reviewError: true,
        },
      }),
      db.agentInstructionProposal.findMany({
        where: { conversationId: agent.id, status: "pending" },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          weekKey: true,
          kind: true,
          before: true,
          after: true,
          reason: true,
          evidence: true,
          createdAt: true,
        },
      }),
      db.agentInstructionProposal.findMany({
        where: { conversationId: agent.id, status: { not: "pending" } },
        orderBy: { decidedAt: "desc" },
        take: DECIDED_SHOWN,
        select: {
          id: true,
          kind: true,
          before: true,
          after: true,
          status: true,
          decidedAt: true,
        },
      }),
    ]);

    const parsed = cards.flatMap((card) => {
      const stats = scorecardStats.safeParse(card.stats);
      if (!stats.success) return [];
      const review = agentReview.safeParse(card.review);
      return [
        {
          ...card,
          stats: stats.data,
          review: review.success ? review.data : null,
        },
      ];
    });
    const current = agent.agentInstructions ?? "";

    return {
      // A review paused after failing is off whatever the switch says.
      weeklyReviewOn: job?.enabled ?? instance.agentReviewEnabled,
      latest: parsed[0] ?? null,
      trend: weekKeys.map((weekKey) => {
        const card = parsed.find((c) => c.weekKey === weekKey);
        return {
          weekKey,
          score: card?.score ?? null,
          corrections: card
            ? card.stats.corrections.corrected + card.stats.corrections.regenerated
            : null,
          failures: card
            ? card.stats.tasks.failed + card.stats.heartbeats.failed
            : null,
        };
      }),
      proposals: pending.map((proposal) => {
        const applied = applyEdit(current, proposal);
        return {
          ...proposal,
          proposed: applied.ok ? applied.text : null,
          diff: applied.ok
            ? foldUnchanged(diffLines(current.trim(), applied.text))
            : [],
        };
      }),
      decided,
    };
  });
