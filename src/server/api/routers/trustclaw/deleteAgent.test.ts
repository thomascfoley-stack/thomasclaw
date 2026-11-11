import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  conversationFindFirst: vi.fn(),
  jobFindMany: vi.fn(),
  txConversationUpdateMany: vi.fn(),
  txConversationFindFirst: vi.fn(),
  txConversationCreate: vi.fn(),
  txJobUpdateMany: vi.fn(),
  txInstanceUpdate: vi.fn(),
  cancelScheduledFire: vi.fn<(jobId: string) => Promise<void>>(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("./activity-memory", () => ({ recordActivity: vi.fn() }));
vi.mock("~/server/agents/standup/room", () => ({
  syncStandupRoomMembers: vi.fn(),
}));
vi.mock("~/server/clients/qstash", () => ({
  cancelScheduledFire: mocks.cancelScheduledFire,
}));
vi.mock("~/server/clients/db", () => {
  const tx = {
    conversation: {
      updateMany: mocks.txConversationUpdateMany,
      findFirst: mocks.txConversationFindFirst,
      create: mocks.txConversationCreate,
    },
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
import { deleteAgent } from "./deleteAgent";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const caller = createCallerFactory(router({ deleteAgent }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

const agent = { id: "lena", title: "Lena", agentRole: "EA" };
const jobs = [
  { id: "hb", kind: "agent_heartbeat", enabled: true },
  { id: "t1", kind: "agent", enabled: true },
  { id: "t2", kind: "agent", enabled: false },
];

type Call = { where: Record<string, unknown>; data: Record<string, unknown> };
const jobUpdates = () =>
  mocks.txJobUpdateMany.mock.calls.map(([arg]) => arg as Call);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.instanceFindUnique.mockResolvedValue({
    id: "inst_1",
    activeConversationId: "other",
  });
  mocks.conversationFindFirst.mockImplementation(
    ({ where }: { where: { id: string } }) =>
      Promise.resolve(
        where.id === "lena"
          ? agent
          : where.id === "sam"
            ? { id: "sam" }
            : null,
      ),
  );
  mocks.jobFindMany.mockResolvedValue(jobs);
  mocks.txConversationUpdateMany.mockResolvedValue({ count: 1 });
  mocks.txJobUpdateMany.mockResolvedValue({ count: 1 });
  mocks.cancelScheduledFire.mockResolvedValue(undefined);
});

describe("deleteAgent", () => {
  it("looks the agent up on the caller's instance, live agents only", async () => {
    await caller.deleteAgent({ id: "lena" });
    expect(mocks.conversationFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: {
        id: "lena",
        instanceId: "inst_1",
        isAgent: true,
        deletedAt: null,
      },
    });
    expect(mocks.jobFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: { instanceId: "inst_1", conversationId: "lena" },
    });
  });

  it("refuses an agent that isn't the caller's or is already deleted", async () => {
    mocks.conversationFindFirst.mockResolvedValue(null);
    await expect(caller.deleteAgent({ id: "theirs" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(mocks.txConversationUpdateMany).not.toHaveBeenCalled();
    expect(mocks.txJobUpdateMany).not.toHaveBeenCalled();
  });

  it("pauses everything by default and remembers what was running", async () => {
    const result = await caller.deleteAgent({ id: "lena" });
    const mark = mocks.txConversationUpdateMany.mock.calls[0]?.[0] as Call;
    expect(mark.where).toMatchObject({ id: "lena", deletedAt: null });
    expect(mark.data.deletedAt).toBeInstanceOf(Date);
    expect(mark.data.deletedJobIds).toEqual(["hb", "t1"]);
    expect(jobUpdates()).toHaveLength(1);
    expect(jobUpdates()[0]).toMatchObject({
      where: { id: { in: ["hb", "t1", "t2"] }, instanceId: "inst_1" },
      data: { enabled: false, nextRunAt: null },
    });
    expect(mocks.cancelScheduledFire.mock.calls.map(([id]) => id)).toEqual([
      "hb",
      "t1",
      "t2",
    ]);
    expect(result).toMatchObject({ paused: 3, moved: 0 });
  });

  it("hands the tasks to another of the caller's agents and still pauses the heartbeat", async () => {
    await caller.deleteAgent({ id: "lena", jobs: "handoff", heirId: "sam" });
    expect(mocks.conversationFindFirst.mock.calls[1]?.[0]).toMatchObject({
      where: { id: "sam", instanceId: "inst_1", isAgent: true, deletedAt: null },
    });
    expect(jobUpdates()).toHaveLength(2);
    expect(jobUpdates()[0]).toMatchObject({
      where: { id: { in: ["hb"] }, instanceId: "inst_1" },
    });
    expect(jobUpdates()[1]).toMatchObject({
      where: { id: { in: ["t1", "t2"] }, instanceId: "inst_1" },
      data: { conversationId: "sam" },
    });
  });

  it("keeps the tasks running unassigned in Scheduled tasks", async () => {
    await caller.deleteAgent({ id: "lena", jobs: "unassign" });
    expect(jobUpdates()[1]).toMatchObject({ data: { conversationId: null } });
  });

  it("refuses a handoff to someone else's agent, to itself, or with no heir", async () => {
    await expect(
      caller.deleteAgent({ id: "lena", jobs: "handoff", heirId: "theirs" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.deleteAgent({ id: "lena", jobs: "handoff", heirId: "lena" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.deleteAgent({ id: "lena", jobs: "handoff" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.txConversationUpdateMany).not.toHaveBeenCalled();
  });

  it("moves the active pointer off the deleted agent", async () => {
    mocks.instanceFindUnique.mockResolvedValue({
      id: "inst_1",
      activeConversationId: "lena",
    });
    mocks.txConversationFindFirst.mockResolvedValue({ id: "recent" });
    const result = await caller.deleteAgent({ id: "lena" });
    expect(mocks.txConversationFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { instanceId: "inst_1", deletedAt: null },
    });
    expect(mocks.txInstanceUpdate).toHaveBeenCalledWith({
      where: { id: "inst_1" },
      data: { activeConversationId: "recent" },
    });
    expect(result.activeConversationId).toBe("recent");
  });

  it("changes nothing when a concurrent delete got there first", async () => {
    mocks.txConversationUpdateMany.mockResolvedValue({ count: 0 });
    await expect(caller.deleteAgent({ id: "lena" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(mocks.txJobUpdateMany).not.toHaveBeenCalled();
    expect(mocks.cancelScheduledFire).not.toHaveBeenCalled();
  });
});
