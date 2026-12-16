import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  scheduleNextFire: vi.fn(),
  cancelScheduledFire: vi.fn(),
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    cronJob: {
      findFirst: mocks.findFirst,
      create: mocks.create,
      update: mocks.update,
    },
    composioClawInstance: {
      findUnique: vi.fn().mockResolvedValue({ user: { timezone: "UTC" } }),
    },
  },
}));
vi.mock("~/server/clients/qstash", () => ({
  scheduleNextFire: mocks.scheduleNextFire,
  cancelScheduledFire: mocks.cancelScheduledFire,
}));

import { syncSmokeBreakJob } from "./job";

const existing = (enabled: boolean) => ({
  id: "job_1",
  enabled,
  nextRunAt: null,
  timezone: "UTC",
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.create.mockResolvedValue({ id: "job_1", nextRunAt: null });
  mocks.update.mockResolvedValue({ id: "job_1", nextRunAt: null });
  mocks.cancelScheduledFire.mockResolvedValue(undefined);
});

describe("syncSmokeBreakJob with ensure", () => {
  it("makes the job switched off when the nightly run is off", async () => {
    mocks.findFirst.mockResolvedValue(null);
    await syncSmokeBreakJob("inst_1", false, { ensure: true });
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          enabled: false,
          nextRunAt: null,
        }) as object,
      }),
    );
    expect(mocks.scheduleNextFire).not.toHaveBeenCalled();
  });

  it("never turns a paused job back on", async () => {
    mocks.findFirst.mockResolvedValue(existing(false));
    await syncSmokeBreakJob("inst_1", true, { ensure: true });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("turns off a job left on while the nightly run is off", async () => {
    mocks.findFirst.mockResolvedValue(existing(true));
    await syncSmokeBreakJob("inst_1", false, { ensure: true });
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ enabled: false }) as object,
      }),
    );
  });
});

describe("syncSmokeBreakJob from the Nightly switch", () => {
  it("turns a paused job on, and makes none when switched off", async () => {
    mocks.findFirst.mockResolvedValue(existing(false));
    await syncSmokeBreakJob("inst_1", true);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    mocks.findFirst.mockResolvedValue(null);
    expect(await syncSmokeBreakJob("inst_1", false)).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
