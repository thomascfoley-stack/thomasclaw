import "server-only";
import { generateText, type LanguageModel } from "ai";
import { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { lightThinking } from "~/server/api/routers/trustclaw/agent/model-traits";
import { resolveAgentModel } from "~/server/api/routers/trustclaw/agent/resolve-model";
import { runPool } from "../bounded";
import { reviewPeriod, safeTimezone } from "../schedule";
import { raiseAgentFlag } from "~/server/api/routers/trustclaw/agent/agent-flags";
import {
  listTeamAgents,
  mirrorTeamRecord,
  ownerFirstName,
  type TeamAgent,
} from "../team";
import type { TeamJobResult } from "../standup/run";
import { correctionTurns } from "./corrections";
import { loadScorecardInput } from "./load";
import {
  describeEdit,
  PROPOSALS_FLAG_TITLE,
  selectNewProposals,
} from "./proposals";
import { buildReviewPrompt, parseReviewReply, type ParsedReview } from "./review-prompt";
import {
  computeScorecard,
  describeStats,
  hadActivity,
  scorecardScore,
} from "./scorecard";
import type { AgentReview } from "./scorecard.schema";

// The Friday pass: a scorecard per agent from the week's rows, a short
// review its own model writes from them (one bounded call, one retry on bad
// JSON), and at most three proposed edits to its instructions. Agents with
// no activity are skipped; a re-run recomputes the numbers and only calls
// the model for agents without a review yet this week.

// Thinking counts as output, so the limit is far above what a review needs, and
// the cap leaves room for the retry after a first try that used all of it.
export const REVIEW_TOKEN_CAP = 40_000;
const REVIEW_MAX_OUTPUT = 16_000;
const REVIEW_TIMEOUT_MS = 60_000;
const CONCURRENCY = 3;
// A review call that starts must be able to finish before the deadline; a
// retry happens only when it still fits.
const RESERVE_MS = REVIEW_TIMEOUT_MS + 10_000;
const FINISH_MARGIN_MS = 5_000;

type AgentOutcome =
  | { kind: "skipped" }
  | { kind: "kept" }
  | {
      kind: "reviewed";
      ok: boolean;
      proposals: number;
      inputTokens: number;
      outputTokens: number;
    };

export async function runWeeklyReview(params: {
  instanceId: string;
  deadlineAt: number;
  now?: Date;
}): Promise<TeamJobResult> {
  const now = params.now ?? new Date();
  const instance = await db.composioClawInstance.findUnique({
    where: { id: params.instanceId },
    select: {
      anthropicModel: true,
      user: { select: { name: true, timezone: true } },
    },
  });
  if (!instance) throw new Error("Instance not found");
  const timezone = safeTimezone(instance.user.timezone);
  const period = reviewPeriod(now, timezone);
  const agents = await listTeamAgents(params.instanceId);
  if (agents.length === 0) {
    return { summary: "No agents yet, so no scorecards.", inputTokens: 0, outputTokens: 0 };
  }
  // A model that can't be resolved (no key) costs the written reviews, not
  // the numbers.
  let model: LanguageModel | null = null;
  let modelError = "The review wasn't written.";
  try {
    model = await resolveAgentModel(params.instanceId, instance.anthropicModel);
  } catch (error) {
    modelError = error instanceof Error ? error.message : String(error);
  }
  const reviewed = new Set(
    (
      await db.agentScorecard.findMany({
        where: {
          instanceId: params.instanceId,
          weekKey: period.weekKey,
          review: { not: Prisma.DbNull },
        },
        select: { conversationId: true },
      })
    ).map((row) => row.conversationId),
  );

  const results = await runPool(
    agents,
    CONCURRENCY,
    (agent) =>
      reviewAgent({
        instanceId: params.instanceId,
        agent,
        ownerName: ownerFirstName(instance.user.name),
        timezone,
        period,
        model,
        modelId: instance.anthropicModel,
        modelError,
        hasReview: reviewed.has(agent.id),
        deadlineAt: params.deadlineAt,
      }),
    params.deadlineAt - RESERVE_MS,
  );

  let inputTokens = 0;
  let outputTokens = 0;
  let written = 0;
  let failed = 0;
  let quiet = 0;
  let proposals = 0;
  let notReached = 0;
  for (const result of results) {
    if (result === "skipped") {
      notReached++;
      continue;
    }
    if (!result.ok) {
      failed++;
      continue;
    }
    const outcome = result.value;
    if (outcome.kind === "skipped") quiet++;
    if (outcome.kind !== "reviewed") continue;
    inputTokens += outcome.inputTokens;
    outputTokens += outcome.outputTokens;
    proposals += outcome.proposals;
    if (outcome.ok) written++;
    else failed++;
  }
  const parts = [
    `${written} ${written === 1 ? "review" : "reviews"} written`,
    `${proposals} ${proposals === 1 ? "suggestion" : "suggestions"}`,
    quiet ? `${quiet} quiet ${quiet === 1 ? "agent" : "agents"} skipped` : null,
    failed ? `${failed} failed` : null,
    notReached ? `${notReached} not reached in time` : null,
  ].filter(Boolean);
  return {
    summary: `Weekly review ${period.weekKey}: ${parts.join(", ")}.`,
    inputTokens,
    outputTokens,
  };
}

async function reviewAgent(p: {
  instanceId: string;
  agent: TeamAgent;
  ownerName: string;
  timezone: string;
  period: { start: Date; end: Date; weekKey: string };
  model: LanguageModel | null;
  modelId: string;
  modelError: string;
  hasReview: boolean;
  deadlineAt: number;
}): Promise<AgentOutcome> {
  const loaded = await loadScorecardInput({
    instanceId: p.instanceId,
    conversationId: p.agent.id,
    start: p.period.start,
    end: p.period.end,
    timezone: p.timezone,
  });
  const stats = computeScorecard(loaded.input);
  if (!hadActivity(stats)) return { kind: "skipped" };
  const score = scorecardScore(stats);
  const statsJson = stats as unknown as Prisma.InputJsonValue;
  const row = await db.agentScorecard.upsert({
    where: {
      conversationId_weekKey: {
        conversationId: p.agent.id,
        weekKey: p.period.weekKey,
      },
    },
    create: {
      instanceId: p.instanceId,
      conversationId: p.agent.id,
      weekKey: p.period.weekKey,
      periodStart: p.period.start,
      periodEnd: p.period.end,
      stats: statsJson,
      score,
    },
    update: {
      periodStart: p.period.start,
      periodEnd: p.period.end,
      stats: statsJson,
      score,
    },
    select: { id: true },
  });
  if (p.hasReview) return { kind: "kept" };

  const past = await db.agentInstructionProposal.findMany({
    where: { conversationId: p.agent.id },
    select: { kind: true, before: true, after: true, status: true, fingerprint: true },
    orderBy: { createdAt: "desc" },
    take: 60,
  });
  const prompt = buildReviewPrompt({
    name: p.agent.title,
    role: p.agent.agentRole,
    instructions: p.agent.agentInstructions,
    ownerName: p.ownerName,
    weekKey: p.period.weekKey,
    stats,
    evidence: {
      corrections: correctionTurns(loaded.input.thread),
      failures: loaded.failures,
      flagTitles: loaded.flagTitles,
    },
    rejected: past
      .filter((proposal) => proposal.status === "rejected")
      .slice(0, 15)
      .map(describeEdit),
    pending: past
      .filter((proposal) => proposal.status === "pending")
      .slice(0, 6)
      .map(describeEdit),
  });
  const written = p.model
    ? await writeReview(p.model, p.modelId, prompt, p.deadlineAt)
    : {
        parsed: { ok: false as const, error: p.modelError },
        inputTokens: 0,
        outputTokens: 0,
      };
  if (!written.parsed.ok) {
    await db.agentScorecard.update({
      where: { id: row.id },
      data: {
        reviewError: written.parsed.error.slice(0, 500),
        inputTokens: written.inputTokens,
        outputTokens: written.outputTokens,
      },
    });
    return {
      kind: "reviewed",
      ok: false,
      proposals: 0,
      inputTokens: written.inputTokens,
      outputTokens: written.outputTokens,
    };
  }

  const { review, proposals: drafts } = written.parsed.reply;
  await db.agentScorecard.update({
    where: { id: row.id },
    data: {
      review: review as unknown as Prisma.InputJsonValue,
      reviewError: null,
      inputTokens: written.inputTokens,
      outputTokens: written.outputTokens,
    },
  });
  const candidates = selectNewProposals(
    drafts,
    p.agent.agentInstructions,
    new Set(past.map((proposal) => proposal.fingerprint)),
  );
  const created = candidates.length
    ? await db.agentInstructionProposal.createMany({
        data: candidates.map((c) => ({
          instanceId: p.instanceId,
          conversationId: p.agent.id,
          weekKey: p.period.weekKey,
          kind: c.kind,
          before: c.before,
          after: c.after,
          reason: c.reason,
          evidence: c.evidence,
          fingerprint: c.fingerprint,
        })),
        skipDuplicates: true,
      })
    : { count: 0 };
  if (created.count > 0) {
    await raiseAgentFlag({
      instanceId: p.instanceId,
      conversationId: p.agent.id,
      title: PROPOSALS_FLAG_TITLE,
      detail: `${created.count} ${created.count === 1 ? "suggestion" : "suggestions"} from my weekly review (${p.period.weekKey}). Open my Work panel to see each change against my current instructions and accept or reject it.`,
    }).catch(() => null);
  }
  mirrorReview(p, stats, review);
  return {
    kind: "reviewed",
    ok: true,
    proposals: created.count,
    inputTokens: written.inputTokens,
    outputTokens: written.outputTokens,
  };
}

async function writeReview(
  model: LanguageModel,
  modelId: string,
  prompt: string,
  deadlineAt: number,
): Promise<{ parsed: ParsedReview; inputTokens: number; outputTokens: number }> {
  let inputTokens = 0;
  let outputTokens = 0;
  let parsed: ParsedReview = {
    ok: false,
    error: "Ran out of time before the review could be written.",
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    if (inputTokens + outputTokens >= REVIEW_TOKEN_CAP) break;
    if (Date.now() + REVIEW_TIMEOUT_MS + FINISH_MARGIN_MS > deadlineAt) break;
    try {
      const response = await generateText({
        model,
        messages: [
          {
            role: "user",
            content: attempt
              ? `${prompt}\n\nYour last answer was not valid JSON. Return only the JSON object.`
              : prompt,
          },
        ],
        maxOutputTokens: REVIEW_MAX_OUTPUT,
        ...lightThinking(modelId),
        maxRetries: 1,
        abortSignal: AbortSignal.timeout(REVIEW_TIMEOUT_MS),
      });
      inputTokens += response.usage.inputTokens ?? 0;
      outputTokens += response.usage.outputTokens ?? 0;
      parsed = parseReviewReply(response.text);
      if (parsed.ok) break;
    } catch (error) {
      parsed = {
        ok: false,
        error: `The review call failed: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
  return { parsed, inputTokens, outputTokens };
}

function mirrorReview(
  p: { instanceId: string; agent: TeamAgent; period: { weekKey: string } },
  stats: Parameters<typeof describeStats>[0],
  review: AgentReview,
): void {
  mirrorTeamRecord(p.instanceId, {
    id: `agent_review_${p.agent.id}_${p.period.weekKey}`,
    type: "agent_review",
    title: `${p.agent.title}'s weekly review ${p.period.weekKey}`,
    text: [
      `${p.agent.title}'s weekly review, ${p.period.weekKey}.`,
      describeStats(stats),
      `How it went: ${review.performance}`,
      `Working together: ${review.collaboration}`,
      `For the user: ${review.toUser}`,
      `For the agent: ${review.toAgent}`,
    ].join("\n\n"),
    metadata: { entity: "agent_review", week: p.period.weekKey },
  });
}
