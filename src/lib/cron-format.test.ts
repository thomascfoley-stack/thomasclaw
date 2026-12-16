import { describe, expect, it, vi } from "vitest";
import {
  formatCronDate,
  formatCronExpression,
  isOneTime,
  isYearly,
  oneTimeOutcome,
  runsOnceText,
} from "./cron-format";

const THIS_YEAR = new Date().getFullYear();

describe("formatCronExpression", () => {
  describe("plain minute/hour phrasing", () => {
    it("renders the top of every hour", () => {
      expect(formatCronExpression("0 * * * *")).toBe("Every hour");
    });

    it("renders a fixed minute past every hour, zero-padded", () => {
      expect(formatCronExpression("30 * * * *")).toBe("Every hour at :30");
      expect(formatCronExpression("5 * * * *")).toBe("Every hour at :05");
    });

    it("renders a daily time", () => {
      expect(formatCronExpression("5 9 * * *")).toBe("Daily at 9:05 AM");
      expect(formatCronExpression("0 0 * * *")).toBe("Daily at 12:00 AM");
    });

    it("renders a weekly day + time", () => {
      expect(formatCronExpression("0 9 * * 1")).toBe("Every Monday at 9:00 AM");
      expect(formatCronExpression("30 17 * * 5")).toBe("Every Friday at 5:30 PM");
      expect(formatCronExpression("0 8 * * 0")).toBe("Every Sunday at 8:00 AM");
    });
  });

  describe("steps and day sets", () => {
    it("renders minute and hour steps", () => {
      expect(formatCronExpression("* * * * *")).toBe("Every minute");
      expect(formatCronExpression("*/15 * * * *")).toBe("Every 15 minutes");
      expect(formatCronExpression("0 */2 * * *")).toBe("Every 2 hours");
    });

    it("renders weekdays, weekends and day lists", () => {
      expect(formatCronExpression("0 17 * * 1-5")).toBe("Weekdays at 5:00 PM");
      expect(formatCronExpression("0 10 * * 0,6")).toBe("Weekends at 10:00 AM");
      expect(formatCronExpression("30 8 * * 1,3,5")).toBe(
        "Mon, Wed, Fri at 8:30 AM",
      );
    });
  });

  describe("isPlain guard - step/range/list syntax falls back to the raw expression", () => {
    it.each([
      "1-5 9 * * *", // range minute
      "0,30 * * * *", // list minute
      "15,45 9 * * 1", // list minute on a weekly job
    ])("returns %s unchanged", (expression) => {
      expect(formatCronExpression(expression)).toBe(expression);
    });
  });

  describe("hour windows and steps (an agent's heartbeat)", () => {
    it("renders an hourly window on weekdays", () => {
      expect(formatCronExpression("0 8-17 * * 1-5")).toBe(
        "Every hour, 8 AM to 5 PM, weekdays",
      );
      expect(formatCronExpression("0 9-17 * * *")).toBe(
        "Every hour, 9 AM to 5 PM",
      );
    });

    it("names the last hour a stepped window actually fires", () => {
      expect(formatCronExpression("0 8-17/2 * * 1-5")).toBe(
        "Every 2 hours, 8 AM to 4 PM, weekdays",
      );
      expect(formatCronExpression("0 8-17/3 * * 1-5")).toBe(
        "Every 3 hours, 8 AM to 5 PM, weekdays",
      );
    });

    it("reads a window that fires once a day as a plain time", () => {
      expect(formatCronExpression("0 8-17/12 * * 1-5")).toBe(
        "Weekdays at 8:00 AM",
      );
    });

    it("renders an hour step on some days", () => {
      expect(formatCronExpression("0 */6 * * 1-5")).toBe(
        "Every 6 hours, weekdays",
      );
      expect(formatCronExpression("0 */4 * * 1")).toBe(
        "Every 4 hours, on Monday",
      );
    });

    it.each(["0 17-8 * * *", "0 8-30 * * *", "0 8-17 * * MON", "0 8-17 1 * *"])(
      "returns %s unchanged",
      (expression) => {
        expect(formatCronExpression(expression)).toBe(expression);
      },
    );
  });

  describe("dates", () => {
    it("renders a one-time task's date, with the year when it isn't this one", () => {
      expect(formatCronExpression(`${THIS_YEAR}-12-20T15:30:00`)).toBe(
        "Dec 20 at 3:30 PM",
      );
      expect(formatCronExpression(`${THIS_YEAR + 1}-01-05T09:00`)).toBe(
        `Jan 5, ${THIS_YEAR + 1} at 9:00 AM`,
      );
    });

    it("shows the time as written when the reader's clock skips it", () => {
      vi.stubEnv("TZ", "America/Los_Angeles");
      expect(formatCronExpression("2027-03-14T02:30:00")).toMatch(/2:30 AM$/);
      vi.unstubAllEnvs();
    });

    it("says that a date in a cron expression comes back every year", () => {
      expect(formatCronExpression("30 15 20 12 *")).toBe(
        "Every year on Dec 20 at 3:30 PM",
      );
      expect(formatCronExpression("0 9 01 02 *")).toBe(
        "Every year on Feb 1 at 9:00 AM",
      );
    });

    it("tells a one-time task from a repeating one", () => {
      expect(isOneTime("2026-12-20T15:30:00")).toBe(true);
      expect(isOneTime("30 15 20 12 *")).toBe(false);
    });

    it("tells a date that comes back every year from other schedules", () => {
      expect(isYearly("30 15 20 12 *")).toBe(true);
      for (const other of [
        "2026-12-20T15:30:00",
        "30 15 * * 1", // weekly
        "30 15 20 * *", // monthly
        "0 * 20 12 *", // every hour of one day
        "30 15 20 12 1", // a date or a weekday
        "30 15 20 12",
      ]) {
        expect(isYearly(other)).toBe(false);
      }
    });

    it("says when a task set to run once runs, always with the year", () => {
      const expression = `${THIS_YEAR}-12-20T15:30:00`;
      expect(runsOnceText({ expression, enabled: true })).toBe(
        `Runs once, on Dec 20, ${THIS_YEAR} at 3:30 PM, then turns off.`,
      );
      expect(runsOnceText({ expression, enabled: false })).toBe(
        `Set to run once, on Dec 20, ${THIS_YEAR} at 3:30 PM. It's still paused.`,
      );
    });

    it("says how a one-time task turned out", () => {
      const ran = new Date();
      expect(oneTimeOutcome({ lastRunAt: ran, lastError: null })).toBe("Done");
      expect(oneTimeOutcome({ lastRunAt: ran, lastError: "No key" })).toBe(
        "Didn't finish",
      );
      expect(oneTimeOutcome({ lastRunAt: null, lastError: null })).toBe(
        "Its time has passed",
      );
    });
  });

  describe("unhandled shapes fall back to the raw expression", () => {
    it.each([
      "0 9 1 * *", // day-of-month set
      "0 9 * 6 *", // month set
      "0 9 1 * 1", // day-of-month AND day-of-week
    ])("returns %s unchanged", (expression) => {
      expect(formatCronExpression(expression)).toBe(expression);
    });

    it("returns malformed expressions unchanged", () => {
      expect(formatCronExpression("0 9 * *")).toBe("0 9 * *"); // 4 fields
      expect(formatCronExpression("0 9 * * * *")).toBe("0 9 * * * *"); // 6 fields
      expect(formatCronExpression("not a cron")).toBe("not a cron");
      expect(formatCronExpression("")).toBe("");
    });
  });

  it("reads day 7 as Sunday and leaves other day tokens raw", () => {
    expect(formatCronExpression("0 9 * * 7")).toBe("Every Sunday at 9:00 AM");
    expect(formatCronExpression("0 9 * * MON")).toBe("0 9 * * MON");
  });
});

describe("formatCronDate", () => {
  it("renders a dash for null", () => {
    expect(formatCronDate(null)).toBe("-");
  });

  it("formats a Date in the local timezone", () => {
    // Construct via local components so the assertion is TZ-independent.
    const date = new Date(THIS_YEAR, 0, 15, 9, 5);
    expect(formatCronDate(date)).toBe("Jan 15, 9:05 AM");
  });

  it("formats an afternoon time with 12-hour AM/PM", () => {
    const date = new Date(THIS_YEAR, 6, 4, 17, 30);
    expect(formatCronDate(date)).toBe("Jul 4, 5:30 PM");
  });

  it("adds the year when it isn't this one", () => {
    const date = new Date(THIS_YEAR + 1, 11, 20, 15, 30);
    expect(formatCronDate(date)).toBe(`Dec 20, ${THIS_YEAR + 1}, 3:30 PM`);
  });
});
