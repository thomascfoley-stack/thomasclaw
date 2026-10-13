import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/env", async () => (await import("./testing/harness")).envModule);
vi.mock(
  "~/server/clients/qstash",
  async () => (await import("./testing/harness")).qstashMock,
);

import { ensureRadarSchedules, getRadarScheduleHealth } from "./schedules";
import { qstashMock, resetEnv } from "./testing/harness";

const BASE = "https://radar.example.com";

function enableQstash() {
  resetEnv({
    NEXT_PUBLIC_APP_URL: BASE,
    QSTASH_TOKEN: "qstash_test",
    QSTASH_CURRENT_SIGNING_KEY: "sig_test",
  });
  qstashMock.isQstashEnabled.mockReturnValue(true);
}

type Schedule = {
  scheduleId: string;
  destination: string;
  cron: string;
  isPaused: boolean;
};
let installed: Map<string, Schedule>;

beforeEach(() => {
  vi.resetAllMocks();
  resetEnv();
  qstashMock.isQstashEnabled.mockReturnValue(false);
  installed = new Map();
  qstashMock.getQstashSchedule.mockImplementation(
    async (id) => installed.get(id) ?? null,
  );
  qstashMock.upsertQstashSchedule.mockImplementation(async (a) => {
    installed.set(a.scheduleId, {
      scheduleId: a.scheduleId,
      destination: a.destination,
      cron: a.cron,
      isPaused: false,
    });
    return { scheduleId: a.scheduleId };
  });
});

describe("ensureRadarSchedules", () => {
  it("is disabled without QStash, without a signing key, or with a localhost base", async () => {
    expect(await ensureRadarSchedules()).toEqual({
      enabled: false,
      schedules: [],
    });
    qstashMock.isQstashEnabled.mockReturnValue(true);
    resetEnv({ NEXT_PUBLIC_APP_URL: BASE, QSTASH_TOKEN: "qstash_test" });
    expect((await ensureRadarSchedules()).enabled).toBe(false);
    resetEnv({
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      QSTASH_TOKEN: "qstash_test",
      QSTASH_CURRENT_SIGNING_KEY: "sig_test",
    });
    expect((await ensureRadarSchedules()).enabled).toBe(false);
    expect(qstashMock.upsertQstashSchedule).not.toHaveBeenCalled();
  });

  it("creates the three schedules with the exact crons, then is idempotent", async () => {
    enableQstash();
    const first = await ensureRadarSchedules();
    expect(first.enabled).toBe(true);
    expect(first.schedules).toEqual([
      {
        scheduleId: "radar-activity-scan",
        destination: `${BASE}/api/radar/scan`,
        cron: "CRON_TZ=America/Los_Angeles 0 7 * * *",
      },
      {
        scheduleId: "radar-roster-weekly",
        destination: `${BASE}/api/radar/roster`,
        cron: "CRON_TZ=America/Los_Angeles 0 6 * * 1",
      },
      {
        scheduleId: "radar-tick",
        destination: `${BASE}/api/radar/tick`,
        cron: "*/10 * * * *",
      },
    ]);
    expect(qstashMock.upsertQstashSchedule).toHaveBeenCalledTimes(3);
    expect(qstashMock.upsertQstashSchedule.mock.calls[0]?.[0]).toMatchObject({
      body: '{"source":"qstash"}',
      retries: 3,
    });

    await ensureRadarSchedules();
    expect(qstashMock.upsertQstashSchedule).toHaveBeenCalledTimes(3);
  });

  it("re-upserts only paused or mismatched schedules", async () => {
    enableQstash();
    await ensureRadarSchedules();
    qstashMock.upsertQstashSchedule.mockClear();
    const tick = installed.get("radar-tick");
    if (tick) tick.isPaused = true;
    const scan = installed.get("radar-activity-scan");
    if (scan) scan.destination = "https://old.example.com/api/radar/scan";

    await ensureRadarSchedules();

    expect(
      qstashMock.upsertQstashSchedule.mock.calls
        .map(([a]) => a.scheduleId)
        .sort(),
    ).toEqual(["radar-activity-scan", "radar-tick"]);
  });
});

describe("ensureRadarSchedules: one daily 07:00 PT activity scan", () => {
  it("without QStash it writes nothing (Vercel Cron alone)", async () => {
    installed.set("radar-activity-scan", {
      scheduleId: "radar-activity-scan",
      destination: `${BASE}/api/radar/scan`,
      cron: "CRON_TZ=America/Los_Angeles 0 7,15 * * *",
      isPaused: false,
    });
    expect(await ensureRadarSchedules()).toEqual({
      enabled: false,
      schedules: [],
    });
    expect(qstashMock.getQstashSchedule).not.toHaveBeenCalled();
    expect(qstashMock.upsertQstashSchedule).not.toHaveBeenCalled();
  });

  it("with QStash it replaces the old 07:00 + 15:00 schedule in place, once", async () => {
    enableQstash();
    installed.set("radar-activity-scan", {
      scheduleId: "radar-activity-scan",
      destination: `${BASE}/api/radar/scan`,
      cron: "CRON_TZ=America/Los_Angeles 0 7,15 * * *",
      isPaused: false,
    });

    const first = await ensureRadarSchedules();

    const activity = first.schedules.filter((x) =>
      x.destination.endsWith("/api/radar/scan"),
    );
    expect(activity).toEqual([
      {
        scheduleId: "radar-activity-scan",
        destination: `${BASE}/api/radar/scan`,
        cron: "CRON_TZ=America/Los_Angeles 0 7 * * *",
      },
    ]);
    expect(installed.get("radar-activity-scan")?.cron).toBe(
      "CRON_TZ=America/Los_Angeles 0 7 * * *",
    );
    expect([...installed.values()].some((x) => x.cron.includes("15"))).toBe(
      false,
    );
    const activityUpserts = () =>
      qstashMock.upsertQstashSchedule.mock.calls.filter(
        ([a]) => a.scheduleId === "radar-activity-scan",
      ).length;
    expect(activityUpserts()).toBe(1);

    // Idempotent: nothing to change on the next call.
    await ensureRadarSchedules();
    expect(activityUpserts()).toBe(1);
  });
});

describe("getRadarScheduleHealth", () => {
  it("is null when QStash is off", async () => {
    expect(await getRadarScheduleHealth()).toBeNull();
  });

  it("flags missing schedules and destination mismatches", async () => {
    enableQstash();
    installed.set("radar-activity-scan", {
      scheduleId: "radar-activity-scan",
      destination: "https://old.example.com/api/radar/scan",
      cron: "CRON_TZ=America/Los_Angeles 0 7 * * *",
      isPaused: false,
    });
    const health = await getRadarScheduleHealth();
    expect(health?.[0]).toMatchObject({
      scheduleId: "radar-activity-scan",
      installed: true,
      destinationMismatch: true,
      expectedDestination: `${BASE}/api/radar/scan`,
    });
    expect(health?.[1]).toMatchObject({
      installed: false,
      destinationMismatch: false,
    });
  });
});
