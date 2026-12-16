// What a failed scheduled run means for its job. An agent's tasks and
// heartbeat retry a few minutes later, up to twice, before the failure
// counts: the occurrence counts once toward auto-pause, and only after its
// retries ran out. Pure.

// Consecutive failures before the job is disabled and the user is told.
export const AUTO_PAUSE_THRESHOLD = 3;
export const AGENT_JOB_RETRIES = 2;
export const AGENT_JOB_RETRY_DELAY_MS = 5 * 60_000;

export type CronFailurePlan =
  | { kind: "retry"; retryAttempt: number; retryAt: Date }
  | {
      kind: "settle";
      consecutiveFailures: number;
      autoPause: boolean;
      // Retries this occurrence already had.
      retried: number;
    };

export function planCronFailure(p: {
  enabled: boolean;
  consecutiveFailures: number;
  retryAttempt: number;
  // The job belongs to an agent and this run wasn't started by hand.
  retryable: boolean;
  now: Date;
}): CronFailurePlan {
  // A paused job's manual run never schedules anything.
  if (p.retryable && p.enabled && p.retryAttempt < AGENT_JOB_RETRIES) {
    return {
      kind: "retry",
      retryAttempt: p.retryAttempt + 1,
      retryAt: new Date(p.now.getTime() + AGENT_JOB_RETRY_DELAY_MS),
    };
  }
  const consecutiveFailures = p.consecutiveFailures + 1;
  return {
    kind: "settle",
    consecutiveFailures,
    // Only on the enabled -> paused transition.
    autoPause: p.enabled && consecutiveFailures >= AUTO_PAUSE_THRESHOLD,
    retried: p.retryAttempt,
  };
}

const PROMPT_IN_TITLE = 80;
const ERROR_IN_DETAIL = 600;

function oneLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

// The "Needs you" item for an agent job that still failed or was paused.
// Titles are stable per job and outcome, so a job failing every hour leaves
// one open item, not one per run.
export function agentJobFailureFlag(p: {
  heartbeat: boolean;
  prompt: string;
  error: string;
  retried: number;
  autoPaused: boolean;
  // It failed after it had already sent or changed something, so it was not
  // tried again.
  notRetried?: boolean;
  // A one-time task, and this was its turn.
  spent?: boolean;
}): { title: string; detail: string } {
  const task = oneLine(p.prompt, PROMPT_IN_TITLE) || "a scheduled task";
  const title = p.heartbeat
    ? p.autoPaused
      ? `Heartbeat paused after ${AUTO_PAUSE_THRESHOLD} failed checks`
      : "Heartbeat check failed"
    : p.autoPaused
      ? `Task paused after ${AUTO_PAUSE_THRESHOLD} failures: ${task}`
      : `Task failed: ${task}`;
  const tries = p.retried > 0 ? p.retried + 1 : 1;
  const detail = [
    `Error: ${oneLine(p.error, ERROR_IN_DETAIL) || "unknown"}`,
    tries > 1
      ? `It ran ${tries} times a few minutes apart and failed each time.`
      : null,
    p.notRetried
      ? "It was not tried again because it had already sent or changed something before it failed. Check what went out before running it by hand."
      : null,
    p.autoPaused
      ? `It is paused now. Fix the cause, then turn it back on ${p.heartbeat ? "in Agent setup, the button at the top of this agent's chat" : "from this agent's Work panel"}.`
      : p.spent
        ? "It was set to run once, so it won't run again by itself. Fix the cause, then press Run now in this agent's Work panel."
        : "It runs again at its next scheduled time.",
  ]
    .filter(Boolean)
    .join("\n");
  return { title, detail };
}
