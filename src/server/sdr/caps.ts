import moment from "moment-timezone";
import { SDR_CAPS, SDR_TIME_ZONE } from "./config";
import { DEFAULT_EMAIL_RAMP, rampCap, type EmailRamp } from "./lane-settings";

// Pure: the daily caps and per-run allowances the runner enforces before any
// enrolment. Prompt text never sets these; the command center can, within
// SDR_LIMITS (lane-settings.ts).

export function ptDateOf(now: Date): string {
  return moment.tz(now, SDR_TIME_ZONE).format("YYYY-MM-DD");
}

export function ptDayStart(now: Date): Date {
  return moment.tz(now, SDR_TIME_ZONE).startOf("day").toDate();
}

export function ptTimeLabel(now: Date): string {
  return moment.tz(now, SDR_TIME_ZONE).format("HH:mm");
}

// The email lane's ramp: the last step whose date is on or before the PT date.
export function emailDailyCap(
  ptDate: string,
  ramp: EmailRamp = DEFAULT_EMAIL_RAMP,
): number {
  return rampCap(ramp, ptDate);
}

export function linkedinDailyCap(): number {
  return SDR_CAPS.linkedin.perDay;
}

// How many this run may enrol: never above the per-run limit, never past the
// day's cap, and never above a manual canary limit. countToday is the larger
// of the ledger's count and Monaco's, so enrolments made outside the SDR
// (by hand, or by the old prompt jobs during the migration) still count.
export function runAllowance(a: {
  perRun: number;
  cap: number;
  countToday: number;
  limitOverride?: number | null;
}): number {
  const left = Math.max(0, a.cap - Math.max(0, a.countToday));
  let allowance = Math.min(a.perRun, left);
  if (a.limitOverride !== undefined && a.limitOverride !== null) {
    allowance = Math.min(allowance, Math.max(0, Math.floor(a.limitOverride)));
  }
  return allowance;
}
