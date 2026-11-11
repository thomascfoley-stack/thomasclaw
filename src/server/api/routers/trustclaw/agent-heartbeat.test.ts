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
  timezone: "America/Los_Angeles",
};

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
      timezone: "UTC",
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
});
