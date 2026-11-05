import moment from "moment-timezone";
import { SDR_TIME_ZONE, SDR_TIMING } from "./config";
import type { EmailRamp, LaneLimits } from "./lane-settings";
import type { LinearClient } from "./linear";
import type { MonacoClient } from "./monaco";
import type { ReplyModel, TokenBudget } from "./reply";
import type { SdrStore } from "./store";
import type { SdrLaneId, SdrRunMode } from "./types";

// What one lane run works with. Lanes are plain functions over this
// context, so tests drive them with fake clients and an in-memory store.

export type SdrRunSettings = {
  operatorMonacoUserId: string;
  emailCampaignId: string;
  emailTemplateId: string;
  linkedinCampaignId: string;
  linearProjectId: string;
  linearAssigneeEmail: string;
  reservedCompanies: string[];
  competitorCompanies: string[];
  emailRamp: EmailRamp;
};

const MAX_LINES = 60;
const MAX_ERRORS = 20;

// The run report. A lane records counts, short lines and errors here; the
// runner, not the lane, turns it into the run's final status.
export class RunReport {
  counts: Record<string, number> = {};
  lines: string[] = [];
  errors: string[] = [];
  blockedReason: string | null = null;

  count(key: string, n = 1): void {
    this.counts[key] = (this.counts[key] ?? 0) + n;
  }

  line(text: string): void {
    if (this.lines.length < MAX_LINES) this.lines.push(text.slice(0, 300));
  }

  error(text: string): void {
    if (this.errors.length < MAX_ERRORS) this.errors.push(text.slice(0, 300));
  }

  block(reason: string): void {
    this.blockedReason ??= reason;
  }
}

export type LaneContext = {
  lane: SdrLaneId;
  runId: string;
  mode: SdrRunMode;
  now: Date;
  ptDate: string;
  settings: SdrRunSettings;
  // The lane's caps, windows and title filters (lane-settings.ts), resolved
  // once by the runner within the code's ceilings.
  limits: LaneLimits;
  monaco: MonacoClient;
  linear: LinearClient;
  store: SdrStore;
  model: ReplyModel | null;
  budget: TokenBudget;
  report: RunReport;
  limitOverride: number | null;
  deadlineAt: number;
  clock: () => number;
  sleep: (ms: number) => Promise<void>;
  // Re-read before every batch of writes: false once the SDR or the lane is
  // paused (or the kill switch is off), so a pause stops a run mid-way.
  stillAllowed: () => Promise<boolean>;
};

export function isDryRun(ctx: LaneContext): boolean {
  return ctx.mode === "dry_run";
}

// True once the run should stop starting screening work and keep the rest
// of its time for writes and notes.
export function nearDeadline(ctx: LaneContext): boolean {
  return ctx.clock() >= ctx.deadlineAt - SDR_TIMING.writeReserveMs;
}

export function pastDeadline(ctx: LaneContext): boolean {
  return ctx.clock() >= ctx.deadlineAt;
}

export function ptIso(date: Date): string {
  return moment.tz(date, SDR_TIME_ZONE).format();
}

// Call as errorText(error instanceof Error ? error : null).
export function errorText(error: Error | null): string {
  return error ? error.message : "non-Error thrown";
}
