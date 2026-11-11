import { agentLabel } from "~/server/api/routers/trustclaw/agent/agent-identity";
import { MAX_PROPOSALS_PER_WEEK } from "./proposals";
import { describeStats } from "./scorecard";
import {
  reviewReply,
  type ReviewReply,
  type ScorecardStats,
} from "./scorecard.schema";

// The one model call per agent per week: the agent's own model writes its
// review from the numbers and this week's evidence, and proposes at most
// three edits to its standing instructions. Pure.

export type ReviewEvidence = {
  // The user's messages that pushed back on the agent this week.
  corrections: string[];
  // Errors from runs that failed this week.
  failures: string[];
  // Titles of what it flagged this week.
  flagTitles: string[];
};

const EVIDENCE_ITEMS = 5;
const EVIDENCE_CHARS = 240;
const INSTRUCTIONS_IN_PROMPT = 8000;

function quoteList(items: string[]): string {
  return items
    .slice(0, EVIDENCE_ITEMS)
    .map((item) => {
      const t = item.replace(/\s+/g, " ").trim();
      return `- ${t.length > EVIDENCE_CHARS ? `${t.slice(0, EVIDENCE_CHARS - 1)}…` : t}`;
    })
    .join("\n");
}

export function buildReviewPrompt(p: {
  name: string;
  role: string | null;
  instructions: string | null;
  ownerName: string;
  weekKey: string;
  stats: ScorecardStats;
  evidence: ReviewEvidence;
  // Edits already turned down or still waiting, described (describeEdit).
  rejected: string[];
  pending: string[];
}): string {
  const owner = p.ownerName;
  const sections = [
    `You are ${agentLabel(p.name, p.role)}, one of ${owner}'s agents. It's the end of the week (${p.weekKey}) and you're writing your own short weekly review from the numbers below. Be honest and specific, cite numbers, and never invent work that isn't in them.`,
    `Your week:\n${describeStats(p.stats)}`,
    p.evidence.corrections.length
      ? `What ${owner} said when pushing back on you:\n${quoteList(p.evidence.corrections)}`
      : null,
    p.evidence.failures.length
      ? `Errors from your failed runs:\n${quoteList(p.evidence.failures)}`
      : null,
    p.evidence.flagTitles.length
      ? `What you flagged for ${owner}:\n${quoteList(p.evidence.flagTitles)}`
      : null,
    p.instructions?.trim()
      ? `Your current standing instructions:\n<instructions>\n${p.instructions.trim().slice(0, INSTRUCTIONS_IN_PROMPT)}\n</instructions>`
      : "You have no standing instructions yet.",
    p.rejected.length
      ? `${owner} already turned these edits down. Never propose them again, in any wording:\n${p.rejected.map((r) => `- ${r}`).join("\n")}`
      : null,
    p.pending.length
      ? `Still waiting for ${owner}'s answer, so don't repeat them:\n${p.pending.map((r) => `- ${r}`).join("\n")}`
      : null,
    `Then propose at most ${MAX_PROPOSALS_PER_WEEK} specific edits to your own standing instructions that this week's evidence supports, or none if nothing does. Each edit is one of:
- "add": a new line ("after").
- "replace": exact text copied from your current instructions ("before") and its new wording ("after").
- "remove": exact text copied from your current instructions ("before").
Each needs a one-sentence "reason" and the "evidence" from this week that shows it.`,
    `Reply with only this JSON object:
{
  "review": {
    "performance": "two or three sentences: how you performed this week",
    "collaboration": "two or three sentences: how ${owner} worked with you",
    "toUser": "one or two sentences: a suggestion or praise for ${owner}",
    "toAgent": "one or two sentences: what you'll keep doing or do better"
  },
  "proposals": [
    { "kind": "add", "after": "...", "reason": "...", "evidence": "..." }
  ]
}`,
  ];
  return sections.filter(Boolean).join("\n\n");
}

function stripFences(text: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  return (fenced?.[1] ?? text).trim();
}

export function extractJsonObject(text: string): string {
  const inner = stripFences(text);
  const start = inner.indexOf("{");
  const end = inner.lastIndexOf("}");
  return start >= 0 && end > start ? inner.slice(start, end + 1) : inner;
}

export type ParsedReview =
  | { ok: true; reply: ReviewReply }
  | { ok: false; error: string };

export function parseReviewReply(text: string): ParsedReview {
  if (!text.trim()) return { ok: false, error: "The model answered with nothing." };
  let parsed: ReturnType<typeof reviewReply.safeParse>;
  try {
    parsed = reviewReply.safeParse(JSON.parse(extractJsonObject(text)));
  } catch {
    return { ok: false, error: "The model's answer was not valid JSON." };
  }
  if (!parsed.success) {
    return {
      ok: false,
      error: `The model's answer didn't match the expected shape (${parsed.error.issues[0]?.message ?? "invalid"}).`,
    };
  }
  return { ok: true, reply: parsed.data };
}
