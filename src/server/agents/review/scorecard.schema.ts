import { z } from "zod";

// What an agent_scorecard row holds in its JSON columns. Shared by the
// weekly pass that writes them and the procedures that read them back.

const ratio = z.number().min(0).max(1).nullable();

export const scorecardStats = z.object({
  tasks: z.object({ runs: z.number(), failed: z.number() }),
  heartbeats: z.object({
    runs: z.number(),
    found: z.number(),
    quiet: z.number(),
    failed: z.number(),
  }),
  flags: z.object({
    raised: z.number(),
    cleared: z.number(),
    open: z.number(),
    medianHoursToClear: z.number().nullable(),
  }),
  work: z.object({
    userMessages: z.number(),
    replies: z.number(),
    activeDays: z.number(),
  }),
  corrections: z.object({ corrected: z.number(), regenerated: z.number() }),
  reliability: ratio,
  acceptance: ratio,
});
export type ScorecardStats = z.infer<typeof scorecardStats>;

function clampedText(max: number) {
  return z
    .string()
    .trim()
    .min(1)
    .transform((s) => (s.length > max ? `${s.slice(0, max - 1)}…` : s));
}

// The three parts the agent's model writes: how it performed, how the user
// worked with it, and suggestions or praise in both directions.
export const agentReview = z.object({
  performance: clampedText(700),
  collaboration: clampedText(700),
  toUser: clampedText(450),
  toAgent: clampedText(450),
});
export type AgentReview = z.infer<typeof agentReview>;

// A proposal as the model wrote it; proposals.ts decides which survive.
export const proposalDraft = z.object({
  kind: z.string().nullish(),
  before: z.string().nullish(),
  after: z.string().nullish(),
  reason: z.string().nullish(),
  evidence: z.string().nullish(),
});
export type ProposalDraft = z.infer<typeof proposalDraft>;

export const reviewReply = z.object({
  review: agentReview,
  proposals: z.array(proposalDraft).max(10).default([]),
});
export type ReviewReply = z.infer<typeof reviewReply>;
