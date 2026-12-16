import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instance: vi.fn(),
  findFirst: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.instance },
    cronJob: {
      findFirst: mocks.findFirst,
      create: mocks.create,
      update: mocks.update,
    },
  },
}));
vi.mock("~/server/clients/qstash", () => ({
  scheduleNextFire: vi.fn().mockResolvedValue(undefined),
  cancelScheduledFire: vi.fn().mockResolvedValue(undefined),
}));

import { syncTeamJobs } from "./jobs";

const paused = {
  id: "job_1",
  enabled: false,
  expression: "30 8 * * 1-5",
  timezone: "UTC",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.instance.mockResolvedValue({
    standupEnabled: true,
    agentReviewEnabled: true,
    user: { timezone: "UTC" },
    _count: { conversations: 1 },
  });
  mocks.create.mockResolvedValue({ id: "job_2", nextRunAt: null });
});

describe("syncTeamJobs", () => {
  it("makes both jobs for a first agent", async () => {
    mocks.findFirst.mockResolvedValue(null);
    await syncTeamJobs("inst_1");
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });

  it("makes nothing while both are off, as on a new account", async () => {
    mocks.instance.mockResolvedValue({
      standupEnabled: false,
      agentReviewEnabled: false,
      user: { timezone: "UTC" },
      _count: { conversations: 1 },
    });
    mocks.findFirst.mockResolvedValue(null);
    await syncTeamJobs("inst_1");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("leaves a paused job paused when a page only checks on it", async () => {
    mocks.findFirst.mockResolvedValue(paused);
    await syncTeamJobs("inst_1");
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("turns on only the ritual that was just switched", async () => {
    mocks.findFirst.mockResolvedValue(paused);
    await syncTeamJobs("inst_1", { switched: ["agent_weekly_review"] });
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.findFirst.mock.calls[1]?.[0]).toMatchObject({
      where: { kind: "agent_weekly_review" },
    });
    expect(mocks.update.mock.calls[0]?.[0]).toMatchObject({
      data: { enabled: true },
    });
  });
});
