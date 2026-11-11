import { createHash } from "node:crypto";
import type { ProposalDraft } from "./scorecard.schema";

// An agent's proposed edits to its own standing instructions: which drafts
// survive, how an edit applies, and the fingerprint that keeps a rejected
// edit from being proposed again. Pure.

export const MAX_PROPOSALS_PER_WEEK = 3;
// The one Needs-you item an agent raises when it has new proposals.
export const PROPOSALS_FLAG_TITLE = "I suggested changes to my instructions";
// Same cap as the agent form (createAgent.schema.ts).
export const INSTRUCTIONS_MAX = 8000;
const BEFORE_MAX = 2000;
const AFTER_MAX = 1000;
const REASON_MAX = 300;
const EVIDENCE_MAX = 400;

export type InstructionEdit =
  | { kind: "add"; before: null; after: string }
  | { kind: "replace"; before: string; after: string }
  | { kind: "remove"; before: string; after: null };

export type ProposalCandidate = InstructionEdit & {
  reason: string;
  evidence: string;
  fingerprint: string;
};

export type ApplyResult =
  | { ok: true; text: string }
  | { ok: false; reason: "missing" | "unchanged" | "too_long" | "invalid" };

function tidy(text: string): string {
  return text
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// The instructions with one edit applied. A replace or remove needs its
// exact text to still be there: when the user has since rewritten that
// part, the proposal no longer applies.
export function applyEdit(
  instructions: string | null,
  edit: { kind: string; before: string | null; after: string | null },
): ApplyResult {
  const current = instructions ?? "";
  let next: string;
  if (edit.kind === "add") {
    if (!edit.after?.trim()) return { ok: false, reason: "invalid" };
    const base = current.trim();
    next = base ? `${base}\n${edit.after.trim()}` : edit.after.trim();
  } else if (edit.kind === "replace" || edit.kind === "remove") {
    const before = edit.before?.trim();
    if (!before) return { ok: false, reason: "invalid" };
    if (edit.kind === "replace" && !edit.after?.trim()) {
      return { ok: false, reason: "invalid" };
    }
    if (!current.includes(before)) return { ok: false, reason: "missing" };
    const replacement =
      edit.kind === "replace" ? (edit.after ?? "").trim() : "";
    // A function, so "$&" and friends in the new text stay literal.
    next = tidy(current.replace(before, () => replacement));
  } else {
    return { ok: false, reason: "invalid" };
  }
  if (next === current.trim()) return { ok: false, reason: "unchanged" };
  if (next.length > INSTRUCTIONS_MAX) return { ok: false, reason: "too_long" };
  return { ok: true, text: next };
}

function normalize(text: string | null): string {
  return (text ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// Wording-insensitive: the same edit with different punctuation or case is
// the same edit.
export function proposalFingerprint(edit: {
  kind: string;
  before: string | null;
  after: string | null;
}): string {
  return createHash("sha256")
    .update(`${edit.kind}\u0000${normalize(edit.before)}\u0000${normalize(edit.after)}`)
    .digest("hex")
    .slice(0, 32);
}

function clamp(text: string | null | undefined, max: number): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

function toEdit(draft: ProposalDraft): InstructionEdit | null {
  const before = draft.before?.trim() ?? "";
  const after = draft.after?.trim() ?? "";
  if (before.length > BEFORE_MAX || after.length > AFTER_MAX) return null;
  switch (draft.kind?.trim().toLowerCase()) {
    case "add":
      return after ? { kind: "add", before: null, after } : null;
    case "replace":
      return before && after ? { kind: "replace", before, after } : null;
    case "remove":
      return before ? { kind: "remove", before, after: null } : null;
    default:
      return null;
  }
}

// The drafts worth keeping, at most three: well-formed, with a reason and
// evidence, applicable to the current instructions, and never proposed
// before (pending, accepted or rejected).
export function selectNewProposals(
  drafts: ProposalDraft[],
  instructions: string | null,
  knownFingerprints: ReadonlySet<string>,
): ProposalCandidate[] {
  const seen = new Set(knownFingerprints);
  const kept: ProposalCandidate[] = [];
  for (const draft of drafts) {
    if (kept.length >= MAX_PROPOSALS_PER_WEEK) break;
    const edit = toEdit(draft);
    const reason = clamp(draft.reason, REASON_MAX);
    const evidence = clamp(draft.evidence, EVIDENCE_MAX);
    if (!edit || !reason || !evidence) continue;
    if (!applyEdit(instructions, edit).ok) continue;
    const fingerprint = proposalFingerprint(edit);
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    kept.push({ ...edit, reason, evidence, fingerprint });
  }
  return kept;
}

// How a past proposal reads in the next review prompt, so the agent knows
// what was turned down.
export function describeEdit(edit: {
  kind: string;
  before: string | null;
  after: string | null;
}): string {
  const short = (text: string | null) => clamp(text, 160);
  if (edit.kind === "add") return `add "${short(edit.after)}"`;
  if (edit.kind === "remove") return `remove "${short(edit.before)}"`;
  return `replace "${short(edit.before)}" with "${short(edit.after)}"`;
}
