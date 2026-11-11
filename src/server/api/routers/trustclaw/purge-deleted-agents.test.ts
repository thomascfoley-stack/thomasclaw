import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  conversationFindMany: vi.fn(),
  jobFindMany: vi.fn(),
  txConversationDeleteMany: vi.fn(),
  txJobDeleteMany: vi.fn(),
  txExecuteRaw: vi.fn(),
  txInstanceUpdateMany: vi.fn(),
  cancelScheduledFire: vi.fn<(jobId: string) => Promise<void>>(),
}));

vi.mock("~/server/clients/qstash", () => ({
  cancelScheduledFire: mocks.cancelScheduledFire,
}));
vi.mock("~/server/clients/db", () => {
  const tx = {
    conversation: { deleteMany: mocks.txConversationDeleteMany },
    cronJob: { deleteMany: mocks.txJobDeleteMany },
    composioClawInstance: { updateMany: mocks.txInstanceUpdateMany },
    $executeRaw: mocks.txExecuteRaw,
  };
  return {
    db: {
      conversation: { findMany: mocks.conversationFindMany },
      cronJob: { findMany: mocks.jobFindMany },
      $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
    },
  };
});

import { purgeDeletedAgents } from "./purge-deleted-agents";

const now = new Date("2026-12-15T00:00:00Z");
const cutoff = new Date("2026-11-15T00:00:00Z");

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.conversationFindMany.mockResolvedValue([
    { id: "lena", instanceId: "inst_1" },
  ]);
  mocks.jobFindMany.mockResolvedValue([{ id: "hb" }, { id: "t1" }]);
  mocks.txConversationDeleteMany.mockResolvedValue({ count: 1 });
  mocks.txJobDeleteMany.mockResolvedValue({ count: 2 });
  mocks.txExecuteRaw.mockResolvedValue(0);
  mocks.txInstanceUpdateMany.mockResolvedValue({ count: 0 });
  mocks.cancelScheduledFire.mockResolvedValue(undefined);
});

describe("purgeDeletedAgents", () => {
  it("only picks agents deleted more than 30 days ago", async () => {
    await purgeDeletedAgents(now);
    expect(mocks.conversationFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: { isAgent: true, deletedAt: { lt: cutoff } },
    });
  });

  it("cancels pending fires, then deletes the agent with its jobs", async () => {
    const result = await purgeDeletedAgents(now);
    expect(mocks.cancelScheduledFire.mock.calls.map(([id]) => id)).toEqual([
      "hb",
      "t1",
    ]);
    expect(mocks.txConversationDeleteMany).toHaveBeenCalledWith({
      where: { id: "lena", isAgent: true, deletedAt: { lt: cutoff } },
    });
    expect(mocks.txJobDeleteMany).toHaveBeenCalledWith({
      where: { instanceId: "inst_1", conversationId: "lena" },
    });
    expect(mocks.txExecuteRaw).toHaveBeenCalledTimes(1);
    expect(mocks.txInstanceUpdateMany).toHaveBeenCalledWith({
      where: { id: "inst_1", activeConversationId: "lena" },
      data: { activeConversationId: null },
    });
    expect(result).toEqual({ purged: 1 });
  });

  it("keeps the jobs of an agent restored in the meantime", async () => {
    mocks.txConversationDeleteMany.mockResolvedValue({ count: 0 });
    const result = await purgeDeletedAgents(now);
    expect(mocks.txJobDeleteMany).not.toHaveBeenCalled();
    expect(result).toEqual({ purged: 0 });
  });

  it("never throws, and one failure doesn't stop the rest", async () => {
    mocks.conversationFindMany.mockResolvedValue([
      { id: "a", instanceId: "inst_1" },
      { id: "b", instanceId: "inst_1" },
    ]);
    mocks.txConversationDeleteMany
      .mockRejectedValueOnce(new Error("db down"))
      .mockResolvedValueOnce({ count: 1 });
    await expect(purgeDeletedAgents(now)).resolves.toEqual({ purged: 1 });

    mocks.conversationFindMany.mockRejectedValue(new Error("db down"));
    await expect(purgeDeletedAgents(now)).resolves.toEqual({ purged: 0 });
  });
});
