import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  conversationFindFirst: vi.fn(),
  jobFindMany: vi.fn(),
  txConversationUpdateMany: vi.fn(),
  txJobUpdateMany: vi.fn(),
  txInstanceUpdate: vi.fn(),
  scheduleNextFire: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("./activity-memory", () => ({ recordActivity: vi.fn() }));
vi.mock("~/server/agents/standup/room", () => ({
  syncStandupRoomMembers: vi.fn(),
}));
vi.mock("~/server/clients/qstash", () => ({
  scheduleNextFire: mocks.scheduleNextFire,
}));
vi.mock("~/server/clients/db", () => {
  const tx = {
    conversation: { updateMany: mocks.txConversationUpdateMany },
    cronJob: { updateMany: mocks.txJobUpdateMany },
    composioClawInstance: { update: mocks.txInstanceUpdate },
  };
  return {
    db: {
      composioClawInstance: { findUnique: mocks.instanceFindUnique },
      conversation: { findFirst: mocks.conversationFindFirst },
      cronJob: { findMany: mocks.jobFindMany },
      $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
    },
  };
});

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { restoreAgent } from "./restoreAgent";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const caller = createCallerFactory(router({ restoreAgent }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

const hourly = { expression: "0 * * * *", timezone: "UTC" };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.instanceFindUnique.mockResolvedValue({ id: "inst_1" });
  mocks.conversationFindFirst.mockResolvedValue({
    id: "lena",
    title: "Lena",
    agentRole: null,
    deletedJobIds: ["hb", "t1"],
  });
  mocks.jobFindMany.mockResolvedValue([
    { id: "hb", kind: "agent_heartbeat", enabled: false, ...hourly },
    { id: "t1", kind: "agent", enabled: false, ...hourly },
  ]);
  mocks.txConversationUpdateMany.mockResolvedValue({ count: 1 });
  mocks.txJobUpdateMany.mockResolvedValue({ count: 1 });
  mocks.scheduleNextFire.mockResolvedValue(undefined);
});

describe("restoreAgent", () => {
  it("only restores a deleted agent on the caller's instance", async () => {
    await caller.restoreAgent({ id: "lena" });
    expect(mocks.conversationFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: {
        id: "lena",
        instanceId: "inst_1",
        isAgent: true,
        deletedAt: { not: null },
      },
    });

    mocks.conversationFindFirst.mockResolvedValue(null);
    await expect(caller.restoreAgent({ id: "theirs" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("re-enables only the jobs that were running at delete time and opens the agent", async () => {
    const result = await caller.restoreAgent({ id: "lena" });
    expect(mocks.jobFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        instanceId: "inst_1",
        conversationId: "lena",
        id: { in: ["hb", "t1"] },
      },
    });
    expect(mocks.txConversationUpdateMany.mock.calls[0]?.[0]).toMatchObject({
      data: { deletedAt: null, deletedJobIds: [] },
    });
    const updates = mocks.txJobUpdateMany.mock.calls.map(
      ([arg]) => arg as { where: { id: string }; data: { nextRunAt: Date } },
    );
    expect(updates.map((u) => u.where.id)).toEqual(["hb", "t1"]);
    expect(updates[0]).toMatchObject({
      where: { instanceId: "inst_1", enabled: false },
      data: { enabled: true, consecutiveFailures: 0, retryAttempt: 0 },
    });
    expect(updates[0]?.data.nextRunAt).toBeInstanceOf(Date);
    expect(mocks.txInstanceUpdate).toHaveBeenCalledWith({
      where: { id: "inst_1" },
      data: { activeConversationId: "lena" },
    });
    expect(mocks.scheduleNextFire).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ id: "lena", resumed: 2 });
  });

  it("leaves alone a job that was paused before the delete", async () => {
    mocks.conversationFindFirst.mockResolvedValue({
      id: "lena",
      title: "Lena",
      agentRole: null,
      deletedJobIds: ["hb"],
    });
    mocks.jobFindMany.mockResolvedValue([
      { id: "hb", kind: "agent_heartbeat", enabled: false, ...hourly },
    ]);
    await caller.restoreAgent({ id: "lena" });
    expect(mocks.txJobUpdateMany).toHaveBeenCalledTimes(1);
    expect(mocks.txJobUpdateMany.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "hb" },
    });
  });
});
