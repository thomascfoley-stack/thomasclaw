import moment from "moment-timezone";
import { isQuietHeartbeat } from "~/server/api/routers/trustclaw/agent/agent-identity";
import { safeTimezone } from "../schedule";
import { correctionTurns, isUserTurn, type ThreadEvent } from "./corrections";
import type { ScorecardStats } from "./scorecard.schema";

// One agent's week as numbers, from rows that already exist: its CronRuns
// (tasks and heartbeats), the flags it raised and the user cleared, and its
// thread. Pure.

export type ScorecardInput = {
  timezone: string;
  runs: Array<{
    heartbeat: boolean;
    status: string;
    resultText: string | null;
  }>;
  // Flags raised during the week.
  flagsRaised: Array<{ createdAt: Date; resolvedAt: Date | null }>;
  // Flags the user cleared during the week, whenever they were raised.
  flagsCleared: Array<{ createdAt: Date; resolvedAt: Date }>;
  openFlags: number;
  thread: ThreadEvent[];
};

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2 === 0
      ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
      : (sorted[mid] ?? 0);
  return Math.round(value * 10) / 10;
}

export function computeScorecard(input: ScorecardInput): ScorecardStats {
  const finished = input.runs.filter((run) => run.status !== "running");
  const tasks = finished.filter((run) => !run.heartbeat);
  const beats = finished.filter((run) => run.heartbeat);
  const beatsOk = beats.filter((run) => run.status === "succeeded");
  const quiet = beatsOk.filter((run) =>
    isQuietHeartbeat(run.resultText ?? ""),
  ).length;

  const timezone = safeTimezone(input.timezone);
  const userTurns = input.thread.filter(
    (e): e is Extract<ThreadEvent, { role: "user" }> =>
      e.role === "user" && isUserTurn(e.text, e.source),
  );
  const replies = input.thread.filter(
    (e): e is Extract<ThreadEvent, { role: "assistant" }> =>
      e.role === "assistant",
  );
  const activeDays = new Set(
    userTurns.map((e) => moment.tz(e.at, timezone).format("YYYY-MM-DD")),
  ).size;
  const corrected = correctionTurns(input.thread).length;
  const regenerated = replies.filter((e) => e.regenerated).length;

  const failed = finished.filter((run) => run.status === "failed").length;
  const reliability =
    finished.length === 0 ? null : (finished.length - failed) / finished.length;
  const acceptance =
    userTurns.length === 0 || replies.length === 0
      ? null
      : 1 - Math.min(1, (corrected + regenerated) / replies.length);

  return {
    tasks: {
      runs: tasks.length,
      failed: tasks.filter((run) => run.status === "failed").length,
    },
    heartbeats: {
      runs: beats.length,
      found: beatsOk.length - quiet,
      quiet,
      failed: beats.length - beatsOk.length,
    },
    flags: {
      raised: input.flagsRaised.length,
      cleared: input.flagsCleared.length,
      open: input.openFlags,
      medianHoursToClear: median(
        input.flagsCleared.map(
          (flag) =>
            (flag.resolvedAt.getTime() - flag.createdAt.getTime()) / 3_600_000,
        ),
      ),
    },
    work: {
      userMessages: userTurns.length,
      replies: replies.length,
      activeDays,
    },
    corrections: { corrected, regenerated },
    reliability: reliability === null ? null : round2(reliability),
    acceptance: acceptance === null ? null : round2(acceptance),
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

// 0-100 from how reliably its runs succeeded and how rarely the user had to
// correct or redo its replies; null when there was neither to score.
export function scorecardScore(stats: ScorecardStats): number | null {
  const parts = [stats.reliability, stats.acceptance].filter(
    (part): part is number => part !== null,
  );
  if (parts.length === 0) return null;
  return Math.round(
    (100 * parts.reduce((sum, part) => sum + part, 0)) / parts.length,
  );
}

// An agent that did nothing all week (no runs, no flags, no thread) is
// skipped: no row and no model call.
export function hadActivity(stats: ScorecardStats): boolean {
  return (
    stats.tasks.runs +
      stats.heartbeats.runs +
      stats.flags.raised +
      stats.flags.cleared +
      stats.work.userMessages +
      stats.work.replies >
    0
  );
}

// The week in plain lines, for the review prompt and the HydraDB copy.
export function describeStats(stats: ScorecardStats): string {
  const pct = (value: number | null) =>
    value === null ? "n/a" : `${Math.round(value * 100)}%`;
  return [
    `Scheduled tasks: ${stats.tasks.runs} runs, ${stats.tasks.failed} failed.`,
    `Heartbeats: ${stats.heartbeats.runs} checks, ${stats.heartbeats.found} found something, ${stats.heartbeats.quiet} were quiet, ${stats.heartbeats.failed} failed.`,
    `Flags: raised ${stats.flags.raised}, the user cleared ${stats.flags.cleared}${stats.flags.medianHoursToClear === null ? "" : ` (median ${stats.flags.medianHoursToClear} h to clear)`}, ${stats.flags.open} still open.`,
    `Working together: the user sent ${stats.work.userMessages} messages on ${stats.work.activeDays} ${stats.work.activeDays === 1 ? "day" : "days"}; you replied ${stats.work.replies} times.`,
    `Corrections: the user pushed back ${stats.corrections.corrected} times and asked for ${stats.corrections.regenerated} replies again.`,
    `Reliability ${pct(stats.reliability)}, acceptance ${pct(stats.acceptance)}.`,
  ].join("\n");
}
