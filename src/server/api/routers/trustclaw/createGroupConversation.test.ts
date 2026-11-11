import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  conversationFindMany: vi.fn(),
  conversationCreate: vi.fn(),
  instanceUpdate: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("./activity-memory", () => ({ recordActivity: vi.fn() }));
vi.mock("~/server/clients/db", () => {
  const tx = {
    conversation: { create: mocks.conversationCreate },
    composioClawInstance: { update: mocks.instanceUpdate },
  };
  return {
    db: {
      composioClawInstance: { findUnique: mocks.instanceFindUnique },
      conversation: { findMany: mocks.conversationFindMany },
      $transaction: (run: (client: typeof tx) => Promise<object>) => run(tx),
    },
  };
});

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { createGroupConversation } from "./createGroupConversation";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const caller = createCallerFactory(router({ createGroupConversation }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.instanceFindUnique.mockResolvedValue({
    id: "inst_1",
    activePersonalityId: null,
    activeMemoryBucket: "general",
  });
  mocks.conversationFindMany.mockResolvedValue([
    { id: "c1", title: "SDR" },
    { id: "c2", title: "Research" },
  ]);
  mocks.conversationCreate.mockResolvedValue({
    id: "g1",
    title: "Deal review",
    lastMessageAt: new Date(),
  });
});

describe("createGroupConversation", () => {
  it("creates a group of the caller's own ordinary chats", async () => {
    await caller.createGroupConversation({
      title: "Deal review",
      memberIds: ["c1", "c2", "c1"],
    });
    expect(mocks.conversationFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        instanceId: "inst_1",
        id: { in: ["c1", "c2"] },
        kind: "chat",
        memberIds: { isEmpty: true },
        deletedAt: null,
      },
    });
    expect(mocks.conversationCreate.mock.calls[0]?.[0]).toMatchObject({
      data: { instanceId: "inst_1", memberIds: ["c1", "c2"] },
    });
  });

  it("refuses a member that isn't one of the caller's chats", async () => {
    mocks.conversationFindMany.mockResolvedValue([{ id: "c1", title: "SDR" }]);
    await expect(
      caller.createGroupConversation({
        title: "Deal review",
        memberIds: ["c1", "someone-elses"],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.conversationCreate).not.toHaveBeenCalled();
  });
});
