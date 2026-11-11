import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  conversationFindFirst: vi.fn(),
  conversationUpdate: vi.fn(),
  personalityFindFirst: vi.fn(),
  bucketFindFirst: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("./activity-memory", () => ({ recordActivity: vi.fn() }));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.instanceFindUnique },
    conversation: {
      findFirst: mocks.conversationFindFirst,
      update: mocks.conversationUpdate,
    },
    personality: { findFirst: mocks.personalityFindFirst },
    memoryBucket: { findFirst: mocks.bucketFindFirst },
  },
}));

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { setConversationAgent } from "./setConversationAgent";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const caller = createCallerFactory(router({ setConversationAgent }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.instanceFindUnique.mockResolvedValue({ id: "inst_1" });
  mocks.conversationFindFirst.mockResolvedValue({ id: "c1", title: "SDR" });
  mocks.personalityFindFirst.mockResolvedValue({ id: "p1" });
  mocks.bucketFindFirst.mockResolvedValue({ id: "b1" });
  mocks.conversationUpdate.mockResolvedValue({
    id: "c1",
    personalityId: "p1",
    memoryBucket: "sales",
  });
});

describe("setConversationAgent", () => {
  it("stores the chat's own personality and bucket", async () => {
    await caller.setConversationAgent({
      id: "c1",
      personalityId: "p1",
      memoryBucket: "sales",
    });
    expect(mocks.conversationFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "c1", instanceId: "inst_1" },
    });
    expect(mocks.conversationUpdate.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "c1" },
      data: { personalityId: "p1", memoryBucket: "sales" },
    });
  });

  it("records an explicit 'no personality' instead of falling back to the default", async () => {
    await caller.setConversationAgent({ id: "c1", personalityId: null });
    expect(mocks.conversationUpdate.mock.calls[0]?.[0]).toMatchObject({
      data: { personalityId: "none" },
    });
  });

  it("refuses a chat that isn't the caller's", async () => {
    mocks.conversationFindFirst.mockResolvedValue(null);
    await expect(
      caller.setConversationAgent({ id: "other", memoryBucket: "sales" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.conversationUpdate).not.toHaveBeenCalled();
  });

  it("refuses a personality or bucket from another account", async () => {
    mocks.personalityFindFirst.mockResolvedValue(null);
    await expect(
      caller.setConversationAgent({ id: "c1", personalityId: "theirs" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    mocks.personalityFindFirst.mockResolvedValue({ id: "p1" });
    mocks.bucketFindFirst.mockResolvedValue(null);
    await expect(
      caller.setConversationAgent({ id: "c1", memoryBucket: "theirs" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.conversationUpdate).not.toHaveBeenCalled();
  });
});
