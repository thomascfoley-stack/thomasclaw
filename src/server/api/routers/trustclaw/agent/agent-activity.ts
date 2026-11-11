import { HEARTBEAT_JOB_KIND, isQuietHeartbeat } from "./agent-identity";

// One line of an agent's activity log, from a CronRun of one of its jobs.
// Pure, shared with the Work panel.

export type AgentRunOutcome =
  | "running"
  // A heartbeat that found nothing: "checked, nothing needed".
  | "quiet"
  // A heartbeat that found something and said so.
  | "reported"
  | "done"
  | "failed";

const JOB_LABEL_MAX = 80;
const SUMMARY_MAX = 240;

function oneLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

export function describeAgentRun(run: {
  status: string;
  error: string | null;
  resultText: string | null;
  job: { kind: string; prompt: string };
}): { heartbeat: boolean; job: string; outcome: AgentRunOutcome; summary: string | null } {
  const heartbeat = run.job.kind === HEARTBEAT_JOB_KIND;
  const job = heartbeat
    ? "Heartbeat"
    : oneLine(run.job.prompt, JOB_LABEL_MAX) || "Scheduled task";
  if (run.status === "running") {
    return { heartbeat, job, outcome: "running", summary: null };
  }
  if (run.status === "failed") {
    return {
      heartbeat,
      job,
      outcome: "failed",
      summary: run.error ? oneLine(run.error, SUMMARY_MAX) : null,
    };
  }
  const text = run.resultText?.trim() ?? "";
  if (heartbeat && (text === "" || isQuietHeartbeat(text))) {
    return {
      heartbeat,
      job,
      outcome: "quiet",
      summary: "Checked, nothing needed",
    };
  }
  return {
    heartbeat,
    job,
    outcome: heartbeat ? "reported" : "done",
    summary: text ? oneLine(text, SUMMARY_MAX) : null,
  };
}
