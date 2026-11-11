import { HEARTBEAT_JOB_KIND } from "./agent-identity";

// Deleting an agent is soft: it is hidden and stopped, restorable for this
// many days, then purged for good by the daily sweep. Pure, shared with the UI.
export const AGENT_RESTORE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

// What happens to the agent's scheduled tasks when it is deleted. Its
// heartbeat always pauses.
//   pause:    paused with the agent, turned back on by a restore
//   handoff:  moved to another agent, keep running in its thread
//   unassign: keep running in the shared "Scheduled tasks" thread
export const AGENT_DELETE_JOB_CHOICES = ["pause", "handoff", "unassign"] as const;
export type AgentDeleteJobChoice = (typeof AGENT_DELETE_JOB_CHOICES)[number];

export function agentPurgeAt(deletedAt: Date): Date {
  return new Date(deletedAt.getTime() + AGENT_RESTORE_DAYS * DAY_MS);
}

// Agents deleted before this moment are past their restore window.
export function agentPurgeCutoff(now: Date): Date {
  return new Date(now.getTime() - AGENT_RESTORE_DAYS * DAY_MS);
}

export interface AgentJobState {
  id: string;
  kind: string;
  enabled: boolean;
}

export interface AgentDeletePlan {
  // Jobs to pause now.
  pause: string[];
  // Tasks to re-point at the heir (or at no agent).
  move: string[];
  // The paused jobs that were running: what a restore turns back on.
  resumeOnRestore: string[];
}

export function planAgentDelete(
  jobs: readonly AgentJobState[],
  choice: AgentDeleteJobChoice,
): AgentDeletePlan {
  const pausing = jobs.filter(
    (job) => job.kind === HEARTBEAT_JOB_KIND || choice === "pause",
  );
  const moving = jobs.filter(
    (job) => job.kind !== HEARTBEAT_JOB_KIND && choice !== "pause",
  );
  return {
    pause: pausing.map((job) => job.id),
    move: moving.map((job) => job.id),
    resumeOnRestore: pausing.filter((job) => job.enabled).map((job) => job.id),
  };
}

// The jobs a restore turns back on: those the delete paused while they were
// running, that still belong to the agent and are still off.
export function planAgentRestore(
  resumeOnRestore: readonly string[],
  jobs: readonly AgentJobState[],
): string[] {
  const wanted = new Set(resumeOnRestore);
  return jobs
    .filter((job) => wanted.has(job.id) && !job.enabled)
    .map((job) => job.id);
}
