import { describe, expect, it } from "vitest";
import { DEFAULT_HEARTBEAT_EXPRESSION } from "./agent-identity";
import {
  DEFAULT_HEARTBEAT_SCHEDULE,
  HEARTBEAT_INTERVALS,
  heartbeatExpression,
  isHeartbeatInterval,
  parseHeartbeatSchedule,
} from "./heartbeat-schedule";
import { computeNextRunAt, validateCronExpression } from "./tools/cron-utils";

describe("heartbeatExpression", () => {
  it("keeps the original hourly weekday expression as the default", () => {
    expect(heartbeatExpression(DEFAULT_HEARTBEAT_SCHEDULE)).toBe(
      DEFAULT_HEARTBEAT_EXPRESSION,
    );
  });

  it("writes work-hours and around-the-clock schedules", () => {
    expect(heartbeatExpression({ everyHours: 2, workHours: true })).toBe(
      "0 8-17/2 * * 1-5",
    );
    expect(heartbeatExpression({ everyHours: 24, workHours: true })).toBe(
      "0 8 * * 1-5",
    );
    expect(heartbeatExpression({ everyHours: 1, workHours: false })).toBe(
      "0 * * * *",
    );
    expect(heartbeatExpression({ everyHours: 12, workHours: false })).toBe(
      "0 */12 * * *",
    );
    expect(heartbeatExpression({ everyHours: 24, workHours: false })).toBe(
      "0 8 * * *",
    );
  });

  it("writes a valid, distinct expression for every choice", () => {
    const seen = new Set<string>();
    for (const workHours of [true, false]) {
      for (const everyHours of HEARTBEAT_INTERVALS) {
        const expression = heartbeatExpression({ everyHours, workHours });
        expect(validateCronExpression(expression)).toBe(true);
        seen.add(expression);
      }
    }
    expect(seen.size).toBe(HEARTBEAT_INTERVALS.length * 2);
  });

  it("only fires on weekdays between 8 and 5 in work hours", () => {
    const expression = heartbeatExpression({ everyHours: 3, workHours: true });
    // Friday 2026-11-13 18:00 New York: next is Monday 8am.
    const next = computeNextRunAt(
      expression,
      "America/New_York",
      new Date("2026-11-13T23:00:00Z"),
    );
    expect(next.toISOString()).toBe("2026-11-16T13:00:00.000Z");
  });
});

describe("parseHeartbeatSchedule", () => {
  it("reads back every expression the picker writes", () => {
    for (const workHours of [true, false]) {
      for (const everyHours of HEARTBEAT_INTERVALS) {
        expect(
          parseHeartbeatSchedule(
            heartbeatExpression({ everyHours, workHours }),
          ),
        ).toEqual({ everyHours, workHours });
      }
    }
  });

  it("tolerates extra whitespace and returns null for anything else", () => {
    expect(parseHeartbeatSchedule("  0  8-17 * * 1-5 ")).toEqual(
      DEFAULT_HEARTBEAT_SCHEDULE,
    );
    expect(parseHeartbeatSchedule("30 9 * * *")).toBeNull();
    expect(parseHeartbeatSchedule("")).toBeNull();
    expect(parseHeartbeatSchedule(null)).toBeNull();
  });
});

describe("isHeartbeatInterval", () => {
  it("accepts only the offered intervals", () => {
    expect(isHeartbeatInterval(6)).toBe(true);
    expect(isHeartbeatInterval(5)).toBe(false);
    expect(isHeartbeatInterval(0)).toBe(false);
  });
});
