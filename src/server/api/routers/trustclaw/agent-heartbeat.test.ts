import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/qstash", () => ({
  scheduleNextFire: vi.fn(),
  cancelScheduledFire: vi.fn(),
}));

import { setAgentHeartbeat } from "./agent-heartbeat";

const findFirst = vi.fn();
const create = vi.fn();
const update = vi.fn();
const client = {
  cronJob: { findFirst, create, update },
} as unknown as Parameters<typeof setAgentHeartbeat>[0];
const base = {
  instanceId: "inst_1",
  conversationId: "c1",
  schedule: { everyHours: 1, workHours: true },
  timezone: "America/Los_Angeles",
} as const;

beforeEach(() => {
  vi.resetAllMocks();
  create.mockResolvedValue({ id: "hb", enabled: true, nextRunAt: new Date() });
  update.mockResolvedValue({ id: "hb", enabled: false, nextRunAt: null });
});

describe("setAgentHeartbeat", () => {
  it("creates an hourly weekday job on the agent's thread the first time", async () => {
    findFirst.mockResolvedValue(null);
    await setAgentHeartbeat(client, { ...base, enabled: true });
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        instanceId: "inst_1",
        conversationId: "c1",
        kind: "agent_heartbeat",
        expression: "0 8-17 * * 1-5",
        timezone: "America/Los_Angeles",
      },
    });
  });

  it("does nothing when it is off and was never on, or already matches", async () => {
    findFirst.mockResolvedValue(null);
    expect(
      await setAgentHeartbeat(client, { ...base, enabled: false }),
    ).toBeNull();
    findFirst.mockResolvedValue({
      id: "hb",
      expression: "0 8-17 * * 1-5",
      timezone: "America/Los_Angeles",
      enabled: true,
    });
    expect(
      await setAgentHeartbeat(client, { ...base, enabled: true }),
    ).toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("pauses an existing heartbeat and clears its next run", async () => {
    findFirst.mockResolvedValue({
      id: "hb",
      expression: "0 8-17 * * 1-5",
      timezone: "UTC",
      enabled: true,
    });
    await setAgentHeartbeat(client, { ...base, enabled: false });
    expect(update.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "hb" },
      data: { enabled: false, nextRunAt: null },
    });
  });

  it("rewrites an existing heartbeat's expression, timezone and next run", async () => {
    findFirst.mockResolvedValue({
      id: "hb",
      expression: "0 8-17 * * 1-5",
      timezone: "UTC",
      enabled: true,
    });
    update.mockResolvedValue({ id: "hb", enabled: true, nextRunAt: new Date() });
    const job = await setAgentHeartbeat(client, {
      ...base,
      enabled: true,
      schedule: { everyHours: 6, workHours: false },
    });
    expect(job).not.toBeNull();
    const data = (
      update.mock.calls[0]?.[0] as {
        data: { expression: string; timezone: string; nextRunAt: Date };
      }
    ).data;
    expect(data).toMatchObject({
      expression: "0 */6 * * *",
      timezone: "America/Los_Angeles",
      enabled: true,
    });
    expect(data.nextRunAt).toBeInstanceOf(Date);
    // Still on: the failure streak and lock are left alone.
    expect(data).not.toHaveProperty("consecutiveFailures");
    expect(data).not.toHaveProperty("lockedBy");
  });

  it("creates the job with the chosen schedule", async () => {
    findFirst.mockResolvedValue(null);
    await setAgentHeartbeat(client, {
      ...base,
      enabled: true,
      schedule: { everyHours: 3, workHours: true },
    });
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      data: { expression: "0 8-17/3 * * 1-5" },
    });
  });

  it("turning it back on clears the failure streak and pending retries", async () => {
    findFirst.mockResolvedValue({
      id: "hb",
      expression: "0 8-17 * * 1-5",
      timezone: "America/Los_Angeles",
      enabled: false,
    });
    await setAgentHeartbeat(client, { ...base, enabled: true });
    expect(update.mock.calls[0]?.[0]).toMatchObject({
      data: { enabled: true, consecutiveFailures: 0, retryAttempt: 0 },
    });
  });
});
