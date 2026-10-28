import { describe, expect, it, vi } from "vitest";

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/clients/db", () => ({ db: {} }));
vi.mock("~/server/clients/qstash", () => ({ isQstashEnabled: () => false }));
vi.mock("~/server/clients/job-queue", () => ({
  isWorkerQueueEnabled: () => false,
}));

import { nextRunAfterRun } from "./dispatch";

// 8 AM Los Angeles on weekdays = 15:00 UTC (PDT).
const WEEKDAYS_8AM = "0 8 * * 1-5";
const TZ = "America/Los_Angeles";

describe("nextRunAfterRun", () => {
  it("moves past an occurrence the run was claimed ahead of", () => {
    vi.useFakeTimers();
    // Friday's daily sweep at 14:36 UTC ran the 15:00 UTC job early.
    vi.setSystemTime(new Date("2026-10-23T14:37:00.000Z"));

    const next = nextRunAfterRun(
      WEEKDAYS_8AM,
      TZ,
      new Date("2026-10-23T15:00:00.000Z"),
    );

    // Monday, not Friday 15:00 again (which Saturday's sweep would have run).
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
});
