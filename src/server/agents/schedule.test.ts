import moment from "moment-timezone";
import { describe, expect, it } from "vitest";
import { computeNextRunAt } from "~/server/api/routers/trustclaw/agent/tools/cron-utils";
import {
  isTeamJobKind,
  planTeamJobSync,
  recentWeekKeys,
  reviewPeriod,
  standupSince,
  TEAM_JOBS,
  weekKeyOf,
} from "./schedule";

const LA = "America/Los_Angeles";
const local = (iso: string, tz = LA) => moment.tz(iso, tz).toDate();
const fmt = (date: Date, tz = LA) =>
  moment.tz(date, tz).format("ddd YYYY-MM-DD HH:mm");

describe("team job schedules", () => {
  it("runs the standup at 8:30 on weekdays in the user's timezone", () => {
    const fromSaturday = local("2026-11-14 12:00");
    const next = computeNextRunAt(TEAM_JOBS.agent_standup.expression, LA, fromSaturday);
    expect(fmt(next)).toBe("Mon 2026-11-16 08:30");
    const fromMonday = computeNextRunAt(TEAM_JOBS.agent_standup.expression, LA, next);
    expect(fmt(fromMonday)).toBe("Tue 2026-11-17 08:30");
  });

  it("runs the weekly review on Friday afternoon in the user's timezone", () => {
    const next = computeNextRunAt(
      TEAM_JOBS.agent_weekly_review.expression,
      "Europe/Berlin",
      local("2026-11-10 09:00", "Europe/Berlin"),
    );
    expect(fmt(next, "Europe/Berlin")).toBe("Fri 2026-11-13 15:00");
  });

  it("names both jobs by their first prompt line", () => {
    expect(TEAM_JOBS.agent_standup.prompt.split("\n")[0]).toBe("Morning standup");
    expect(TEAM_JOBS.agent_weekly_review.prompt.split("\n")[0]).toBe("Weekly review");
  });

  it("recognises its own job kinds only", () => {
    expect(isTeamJobKind("agent_standup")).toBe(true);
    expect(isTeamJobKind("agent_weekly_review")).toBe(true);
    expect(isTeamJobKind("agent_heartbeat")).toBe(false);
    expect(isTeamJobKind("agent")).toBe(false);
  });
});

describe("planTeamJobSync", () => {
  it("creates a job only when wanted and missing", () => {
    expect(planTeamJobSync(null, true)).toBe("create");
    expect(planTeamJobSync(null, false)).toBe("none");
  });

  it("only flips an existing job's enabled flag", () => {
    expect(planTeamJobSync({ enabled: true }, true)).toBe("none");
    expect(planTeamJobSync({ enabled: false }, false)).toBe("none");
    expect(planTeamJobSync({ enabled: false }, true)).toBe("enable");
    expect(planTeamJobSync({ enabled: true }, false)).toBe("disable");
  });
});

describe("standupSince", () => {
  it("uses the previous standup when it was this past week", () => {
    const previous = local("2026-11-13 08:30");
    expect(standupSince(previous, local("2026-11-16 08:30"), LA)).toBe(previous);
  });

  it("looks back to Friday on a Monday without a previous standup", () => {
    expect(fmt(standupSince(null, local("2026-11-16 08:30"), LA))).toBe(
      "Fri 2026-11-13 08:30",
    );
  });

  it("looks back one day midweek without a previous standup", () => {
    expect(fmt(standupSince(null, local("2026-11-18 08:30"), LA))).toBe(
      "Tue 2026-11-17 08:30",
    );
  });

  it("ignores a previous standup older than a week or in the future", () => {
    const now = local("2026-11-18 08:30");
    expect(fmt(standupSince(local("2026-11-01 08:30"), now, LA))).toBe(
      "Tue 2026-11-17 08:30",
    );
    expect(fmt(standupSince(local("2026-11-19 08:30"), now, LA))).toBe(
      "Tue 2026-11-17 08:30",
    );
  });
});

describe("review weeks", () => {
  it("covers the seven days up to the run, filed under its ISO week", () => {
    const now = local("2026-11-13 15:00");
    const period = reviewPeriod(now, LA);
    expect(period.end).toBe(now);
    expect(now.getTime() - period.start.getTime()).toBe(7 * 86_400_000);
    expect(period.weekKey).toBe("2026-W46");
  });

  it("uses the user's timezone for the week key", () => {
    // Sunday evening in Los Angeles is already Monday in UTC.
    const at = local("2026-11-15 20:00");
    expect(weekKeyOf(at, LA)).toBe("2026-W46");
    expect(weekKeyOf(at, "UTC")).toBe("2026-W47");
  });

  it("lists recent weeks oldest first, across a 53-week year boundary", () => {
    expect(recentWeekKeys(local("2027-01-06 12:00"), LA, 3)).toEqual([
      "2026-W52",
      "2026-W53",
      "2027-W01",
    ]);
  });
});
