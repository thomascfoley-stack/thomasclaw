import moment from "moment-timezone";

// The agents' two team rituals ride the cron contract as their own job
// kinds, one of each per instance. Both are off until the user turns them on
// (accounts from before that started with both on), and a job is made once its
// ritual is on and the user has an agent. Pure: the decisions here are tested;
// jobs.ts does the writes.

export const STANDUP_JOB_KIND = "agent_standup";
export const WEEKLY_REVIEW_JOB_KIND = "agent_weekly_review";
export const TEAM_JOB_KINDS = [
  STANDUP_JOB_KIND,
  WEEKLY_REVIEW_JOB_KIND,
] as const;
export type TeamJobKind = (typeof TEAM_JOB_KINDS)[number];

// The first prompt line names the job in Scheduled tasks and the office.
export const TEAM_JOBS: Record<
  TeamJobKind,
  { expression: string; prompt: string }
> = {
  // 8:30 on weekdays, in the user's timezone.
  agent_standup: {
    expression: "30 8 * * 1-5",
    prompt:
      "Morning standup\nEach agent says what it did since the last standup, what it will do today and what it needs from you, in the Standup room.",
  },
  // Friday at 3 PM, in the user's timezone.
  agent_weekly_review: {
    expression: "0 15 * * 5",
    prompt:
      "Weekly review\nA scorecard and a short review for each agent, and the changes it suggests to its own instructions.",
  },
};

export function isTeamJobKind(kind: string): kind is TeamJobKind {
  return (TEAM_JOB_KINDS as readonly string[]).includes(kind);
}

export type TeamJobSync = "none" | "create" | "enable" | "disable";

// What to do with an instance's job for one ritual. A job that exists keeps
// its expression and timezone (the user may have moved it); only its
// enabled flag follows the setting.
export function planTeamJobSync(
  existing: { enabled: boolean } | null,
  wanted: boolean,
): TeamJobSync {
  if (!existing) return wanted ? "create" : "none";
  if (existing.enabled === wanted) return "none";
  return wanted ? "enable" : "disable";
}

export function safeTimezone(timezone: string | null | undefined): string {
  return timezone && moment.tz.zone(timezone) ? timezone : "UTC";
}

const STANDUP_LOOKBACK_MAX_DAYS = 7;

// "Since the last standup": the previous run when there was one this past
// week, else the previous weekday at the same local time (Monday looks back
// to Friday).
export function standupSince(
  previousRunAt: Date | null,
  now: Date,
  timezone: string,
): Date {
  const oldest = now.getTime() - STANDUP_LOOKBACK_MAX_DAYS * 86_400_000;
  if (
    previousRunAt &&
    previousRunAt.getTime() < now.getTime() &&
    previousRunAt.getTime() >= oldest
  ) {
    return previousRunAt;
  }
  const local = moment.tz(now, safeTimezone(timezone)).subtract(1, "day");
  while (local.isoWeekday() > 5) local.subtract(1, "day");
  return local.toDate();
}

const WEEK_MS = 7 * 86_400_000;

// A review covers the seven days up to the run, so weekly runs leave no gap
// whatever day they land on; it is filed under the run's ISO week.
export function reviewPeriod(
  now: Date,
  timezone: string,
): { start: Date; end: Date; weekKey: string } {
  return {
    start: new Date(now.getTime() - WEEK_MS),
    end: now,
    weekKey: weekKeyOf(now, timezone),
  };
}

export function weekKeyOf(at: Date, timezone: string): string {
  return moment.tz(at, safeTimezone(timezone)).format("GGGG-[W]WW");
}

// "Tuesday, Nov 11"
export function localDayLabel(at: Date, timezone: string): string {
  return moment.tz(at, safeTimezone(timezone)).format("dddd, MMM D");
}

// The weeks a trend shows, oldest first, ending with the given week.
export function recentWeekKeys(
  now: Date,
  timezone: string,
  count: number,
): string[] {
  const local = moment.tz(now, safeTimezone(timezone));
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    keys.push(local.clone().subtract(i, "weeks").format("GGGG-[W]WW"));
  }
  return keys;
}
