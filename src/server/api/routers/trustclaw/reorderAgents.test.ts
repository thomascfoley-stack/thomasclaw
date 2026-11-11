import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  conversationFindMany: vi.fn(),
  conversationUpdateMany: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.instanceFindUnique },
    conversation: {
      findMany: mocks.conversationFindMany,
      updateMany: mocks.conversationUpdateMany,
    },
    $transaction: mocks.transaction,
  },
}));

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { reorderAgents } from "./reorderAgents";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const createCaller = createCallerFactory(router({ reorderAgents }));
const caller = createCaller({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

interface OrderWrite {
  where: { id: string; instanceId: string; isAgent: boolean };
  data: { agentOrder: number };
}

function writes(): OrderWrite[] {
  return mocks.conversationUpdateMany.mock.calls.map(
    (call) => call[0] as OrderWrite,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.instanceFindUnique.mockResolvedValue({ id: "inst_1" });
  mocks.conversationFindMany.mockResolvedValue([
    { id: "a", title: "Ada", agentOrder: null },
    { id: "b", title: "Bo", agentOrder: null },
    { id: "c", title: "Cy", agentOrder: null },
  ]);
  mocks.conversationUpdateMany.mockResolvedValue({ count: 1 });
  mocks.transaction.mockResolvedValue([]);
});

describe("reorderAgents", () => {
  it("numbers the user's agents in the order given", async () => {
    expect(await caller.reorderAgents({ ids: ["c", "a", "b"] })).toEqual({
      order: ["c", "a", "b"],
    });

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(writes()).toEqual([
      {
        where: { id: "c", instanceId: "inst_1", isAgent: true },
        data: { agentOrder: 0 },
      },
      {
        where: { id: "a", instanceId: "inst_1", isAgent: true },
        data: { agentOrder: 1 },
      },
      {
        where: { id: "b", instanceId: "inst_1", isAgent: true },
        data: { agentOrder: 2 },
      },
    ]);
  });

  it("keeps an agent the list missed, after the listed ones", async () => {
    const result = await caller.reorderAgents({ ids: ["b", "a"] });

    expect(result.order).toEqual(["b", "a", "c"]);
    expect(writes().at(-1)?.data).toEqual({ agentOrder: 2 });
  });

  it("refuses a deleted agent and keeps deleted ones after the live roster", async () => {
    mocks.conversationFindMany.mockResolvedValue([
      { id: "a", title: "Ada", agentOrder: 0, deletedAt: null },
      { id: "z", title: "Zed", agentOrder: 1, deletedAt: new Date() },
      { id: "c", title: "Cy", agentOrder: 2, deletedAt: null },
    ]);
    await expect(caller.reorderAgents({ ids: ["z", "a"] })).rejects.toThrow(
      "out of date",
    );

    const result = await caller.reorderAgents({ ids: ["a"] });
    expect(result.order).toEqual(["a", "c"]);
    expect(writes().map((w) => [w.where.id, w.data.agentOrder])).toEqual([
      ["a", 0],
      ["c", 1],
      ["z", 2],
    ]);
  });

  it("refuses an id that is not one of the user's agents", async () => {
    await expect(
      caller.reorderAgents({ ids: ["a", "someone-else"] }),
    ).rejects.toThrow("out of date");
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("refuses a list that names an agent twice", async () => {
    await expect(caller.reorderAgents({ ids: ["a", "a"] })).rejects.toThrow(
      "out of date",
    );
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
