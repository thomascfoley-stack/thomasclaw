import type { GeneratedSegment } from "../generate-segment";
import { SEGMENT_NOTICES } from "../run-segments";
import { stripToolResultEchoes } from "../strip-tool-echoes";
import { isOpenHandoff } from "./handoff-status";

export {
  HANDOFF_STATUSES,
  OPEN_HANDOFF_STATUSES,
  isHandoffStatus,
  isOpenHandoff,
  type HandoffStatus,
} from "./handoff-status";

// Delegation between the user's agents (delegate_to_agent): the rules, as
// pure functions. A handoff is a row in agent_handoff; the receiving agent
// does the work in its own thread and the result is posted back.

// Every segment of a delegated run touches its row, and a segment ends
// inside 300s. An open handoff nobody touched for this long has no run
// behind it (a lost dispatch, a killed function).
export const HANDOFF_STALE_MS = 10 * 60 * 1000;

// One run may hand work to this many agents, however it was talked into it.
export const MAX_HANDOFFS_PER_RUN = 3;

export const HANDOFF_TITLE_MAX = 120;
export const HANDOFF_BRIEF_MAX = 4000;
export const HANDOFF_RESULT_MAX = 2000;

export const STALE_HANDOFF_ERROR = "The run stopped without reporting back.";

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

// Where delegate_to_agent exists at all: an ordinary run. Not an agent that
// is answering another agent, checking on its own or doing handed-over work
// (no chains), never the Assistant thread, and not in incognito (a handoff
// writes into another thread).
export function runCanDelegate(run: {
  consult: boolean;
  heartbeat: boolean;
  handoff: boolean;
  assistantThread: boolean;
  incognito: boolean;
}): boolean {
  return (
    !run.consult &&
    !run.heartbeat &&
    !run.handoff &&
    !run.assistantThread &&
    !run.incognito
  );
}

export function handoffIsStale(
  handoff: { status: string; updatedAt: Date },
  now: Date,
): boolean {
  return (
    isOpenHandoff(handoff.status) &&
    now.getTime() - handoff.updatedAt.getTime() > HANDOFF_STALE_MS
  );
}

// The card's label: what the model gave, else the brief's first line.
export function handoffTitle(title: string | undefined, brief: string): string {
  const given = title?.replace(/\s+/g, " ").trim();
  if (given) return clip(given, HANDOFF_TITLE_MAX);
  const firstLine = brief.trim().split("\n")[0] ?? "";
  return clip(firstLine.replace(/\s+/g, " "), HANDOFF_TITLE_MAX) || "Handoff";
}

export type HandoffOutcome =
  | { status: "done"; summary: string }
  | { status: "failed"; error: string }
  | { status: "stopped" };

// What one segment of the delegated run means for the handoff: keep going,
// or finish it one way or another. A chain that ends unfinished (cap, a
// stalled step) is a failed handoff, never a quiet one.
export function decideHandoffStep(
  segment: Pick<GeneratedSegment, "end" | "errorMessage" | "stopped" | "text">,
): { kind: "continue" } | { kind: "finish"; outcome: HandoffOutcome } {
  if (segment.stopped)
    return { kind: "finish", outcome: { status: "stopped" } };
  if (segment.errorMessage !== null) {
    return {
      kind: "finish",
      outcome: {
        status: "failed",
        error: clip(segment.errorMessage, HANDOFF_RESULT_MAX),
      },
    };
  }
  const { end } = segment;
  if (end.kind === "continue") return { kind: "continue" };
  if (end.kind === "done") {
    const report = stripToolResultEchoes(segment.text).trim();
    return {
      kind: "finish",
      outcome: {
        status: "done",
        summary: report
          ? clip(report, HANDOFF_RESULT_MAX)
          : "Finished without a written report.",
      },
    };
  }
  return {
    kind: "finish",
    outcome: { status: "failed", error: SEGMENT_NOTICES[end.kind] },
  };
}

// What is posted back into the delegating agent's thread.
export function renderHandoffReport(report: {
  agent: string;
  title: string;
  outcome: HandoffOutcome;
}): string {
  const { agent, title, outcome } = report;
  if (outcome.status === "done") {
    return `**${agent} finished the handoff "${title}".**\n\n${outcome.summary}`;
  }
  if (outcome.status === "stopped") {
    return `**The handoff "${title}" to ${agent} was stopped before it finished.**`;
  }
  return `**${agent} couldn't finish the handoff "${title}".**\n\n${outcome.error}`;
}
