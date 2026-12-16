import { describe, expect, it, vi } from "vitest";

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/clients/db", () => ({ db: {} }));

import { nextRunAfterMiss, nextRunAfterRun } from "./dispatch";

// 8 AM Los Angeles on weekdays = 15:00 UTC (PDT).
const WEEKDAYS_8AM = "0 8 * * 1-5";
const TZ = "America/Los_Angeles";
// 3:30 PM there = 23:30 UTC (PST).
const ONCE = "2026-12-20T15:30:00";

describe("nextRunAfterRun", () => {
  it("moves past an occurrence the run was claimed ahead of", () => {
    vi.useFakeTimers();
    // Friday's 15:00 UTC job ran early, at 14:36 UTC.
    vi.setSystemTime(new Date("2026-10-23T14:37:00.000Z"));

    const next = nextRunAfterRun(
      WEEKDAYS_8AM,
      TZ,
      new Date("2026-10-23T15:00:00.000Z"),
    );

    // Monday, not Friday 15:00 again.
    expect(next?.toISOString()).toBe("2026-10-26T15:00:00.000Z");
    vi.useRealTimers();
  });

  it("counts from now when the claimed occurrence already passed", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-23T16:00:00.000Z"));

    const next = nextRunAfterRun(
      WEEKDAYS_8AM,
      TZ,
      new Date("2026-10-23T15:00:00.000Z"),
    );

    expect(next?.toISOString()).toBe("2026-10-26T15:00:00.000Z");
    vi.useRealTimers();
  });

  it("has nothing after a one-time task's moment, even when it ran early", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T23:29:00.000Z"));
    const at = new Date("2026-12-20T23:30:00.000Z");

    expect(nextRunAfterRun(ONCE, TZ, at)).toBeNull();
    // Run by hand before its moment, it still has its turn to come.
    expect(nextRunAfterRun(ONCE, TZ, null)).toEqual(at);
    vi.useRealTimers();
  });
});

describe("nextRunAfterMiss", () => {
  it("keeps a one-time task due and moves a repeating one on", () => {
    vi.useFakeTimers();
    const now = new Date("2026-12-20T23:40:00.000Z");
    vi.setSystemTime(now);

    expect(nextRunAfterMiss(ONCE, TZ)).toEqual(now);
    expect(nextRunAfterMiss(WEEKDAYS_8AM, TZ)?.toISOString()).toBe(
      "2026-12-21T16:00:00.000Z",
    );
    vi.useRealTimers();
  });
});
