import { stepCountIs } from "ai";
import type { FinishReason, StopCondition, ToolSet } from "ai";

// Long web runs are cut into SEGMENTS. Vercel hard-kills a function at its
// 300s maxDuration (after() work included) and a kill skips every cleanup
// path: the run's tool work is never persisted, the reply row stays empty and
// the chat shows "thinking" until the claim goes stale - so a big job died the
// same way on every retry. Instead each segment stops on its own well inside
// that ceiling, persists what it did, and hands the run to a fresh invocation
// (/api/chat/continue) that picks up from the persisted transcript.

// Measured from the start of the invocation, so setup time counts too.
// After SOFT no new step starts; a step still running at HARD is aborted,
// which leaves time to persist and hand off before the 300s kill.
export const SEGMENT_SOFT_MS = 200_000;
export const SEGMENT_HARD_MS = 255_000;
// Per-segment step cap - the run as a whole is bounded by MAX_RUN_SEGMENTS.
export const SEGMENT_MAX_STEPS = 100;
// ~2 hours of work before a chain pauses and asks the user to continue.
export const MAX_RUN_SEGMENTS = 30;

export function segmentStopConditions(
  invocationStartedAt: number,
): Array<StopCondition<ToolSet>> {
  return [
    stepCountIs(SEGMENT_MAX_STEPS),
    () => Date.now() - invocationStartedAt >= SEGMENT_SOFT_MS,
  ];
}

// The hidden user turn that opens every segment after the first. Persisted as
// `hidden`, so it never shows in the chat or re-enters later contexts.
export const CONTINUE_PROMPT =
  "[Automatic continuation: your previous working segment hit the server's time limit and was checkpointed - everything above is the work you've done so far on the user's latest request. Pick up exactly where you left off. Don't restart, don't redo finished steps, and don't re-announce the plan. A tool result that came back empty may have been interrupted - check before repeating a write. When the whole task is done, give the user the final answer.]";

// Opens the segment that follows a reply the user added to while it was
// finishing: the addition is the last thing in the transcript.
export const STEER_CONTINUE_PROMPT =
  "[Automatic continuation: the user sent the message above while you were finishing your last reply, so you haven't dealt with it yet. Do that now, building on the work already done: extend or correct it, and don't repeat what you already said.]";

export function isContinuePrompt(text: string): boolean {
  return text.startsWith("[Automatic continuation:");
}

export type SegmentEnd =
  // Finished, failed or stopped - nothing more to do.
  | { kind: "done" }
  // Cut by the segment budget mid-task - hand off to the next segment.
  | { kind: "continue" }
  // Still working, but the chain is out of segments.
  | { kind: "cap" }
  // Cut by the budget before a single step completed - handing off would just
  // repeat the same too-long step forever.
  | { kind: "stalled" }
  // Cut mid-task in a chat that keeps no history (incognito): a next segment
  // would start blind.
  | { kind: "noHistory" };

export function decideSegmentEnd(params: {
  userStopped: boolean;
  budgetExpired: boolean;
  hadError: boolean;
  finishReason: FinishReason | null;
  completedSteps: number;
  segment: number;
  canResume: boolean;
}): SegmentEnd {
  const { userStopped, budgetExpired, hadError, finishReason, segment } = params;
  if (userStopped || hadError) return { kind: "done" };
  // The tool loop only ends on a "tool-calls" step when a stop condition cut
  // it while the model still wanted to work.
  const cut = budgetExpired || finishReason === "tool-calls";
  if (!cut) return { kind: "done" };
  if (!params.canResume) return { kind: "noHistory" };
  if (params.completedSteps === 0) return { kind: "stalled" };
  if (segment >= MAX_RUN_SEGMENTS) return { kind: "cap" };
  return { kind: "continue" };
}

export const SEGMENT_NOTICES = {
  cap: `[Paused after ${MAX_RUN_SEGMENTS} rounds of work - the most one request runs on its own. Reply "continue" to pick it back up.]`,
  stalled:
    '[Paused: a single step ran past the server\'s time limit, so the task couldn\'t make progress. Reply "continue" to try again, or break the task into smaller pieces.]',
  noHistory:
    "[Paused at the server's time limit. Incognito chats keep no history, so a long task can't pick back up - turn incognito off to run it to completion.]",
  handoffFailed:
    '[Paused: the task couldn\'t continue automatically after a checkpoint. Reply "continue" to pick it back up.]',
} as const;
