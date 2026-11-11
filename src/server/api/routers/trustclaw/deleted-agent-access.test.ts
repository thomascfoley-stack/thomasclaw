import { beforeEach, describe, expect, it, vi } from "vitest";

// A deleted agent can't be opened, edited, hard-deleted or listed, and
// getDeletedAgents only shows the caller's own.
const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  conversationFindFirst: vi.fn(),
  conversationFindMany: vi.fn(),
  conversationCount: vi.fn(),
  instanceUpdate: vi.fn(),
  messageFindMany: vi.fn(),
  jobFindMany: vi.fn(),
  flagFindMany: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("./activity-memory", () => ({ recordActivity: vi.fn() }));
vi.mock("~/server/clients/qstash", () => ({
  cancelScheduledFire: vi.fn(),
  scheduleNextFire: vi.fn(),
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: {
      findUnique: mocks.instanceFindUnique,
      update: mocks.instanceUpdate,
    },
    conversation: {
      findFirst: mocks.conversationFindFirst,
      findMany: mocks.conversationFindMany,
      count: mocks.conversationCount,
    },
    message: { findMany: mocks.messageFindMany },
    cronJob: { findMany: mocks.jobFindMany },
    agentFlag: { findMany: mocks.flagFindMany },
  },
}));

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { deleteConversation } from "./deleteConversation";
import { getConversations } from "./getConversations";
import { getDeletedAgents } from "./getDeletedAgents";
import { getNeedsYou } from "./getNeedsYou";
import { setActiveConversation } from "./setActiveConversation";
import { updateAgent } from "./updateAgent";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const caller = createCallerFactory(
  router({
    deleteConversation,
    getConversations,
    getDeletedAgents,
    getNeedsYou,
    setActiveConversation,
    updateAgent,
  }),
)({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.instanceFindUnique.mockResolvedValue({
    id: "inst_1",
    activeConversationId: "c1",
    user: { timezone: "UTC" },
  });
  mocks.conversationFindMany.mockResolvedValue([]);
  mocks.conversationCount.mockResolvedValue(0);
  mocks.flagFindMany.mockResolvedValue([]);
});

describe("deleted agents", () => {
  it("can't be opened", async () => {
    mocks.conversationFindFirst.mockResolvedValue(null);
    await expect(
      caller.setActiveConversation({ id: "lena" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.conversationFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "lena", instanceId: "inst_1", deletedAt: null },
    });
    expect(mocks.instanceUpdate).not.toHaveBeenCalled();
  });

  it("can't be edited", async () => {
    mocks.conversationFindFirst.mockResolvedValue(null);
    await expect(
      caller.updateAgent({
        id: "lena",
        name: "Lena",
        role: "",
        color: "pink",
        look: "",
        instructions: "",
        heartbeat: true,
        heartbeatEveryHours: 1,
        heartbeatWorkHours: true,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.conversationFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "lena", instanceId: "inst_1", deletedAt: null },
    });
  });

  it("are left out of the conversation list, which counts them", async () => {
    mocks.conversationCount.mockResolvedValue(2);
    const result = await caller.getConversations();
    expect(mocks.conversationFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: { instanceId: "inst_1", deletedAt: null },
    });
    expect(mocks.conversationCount.mock.calls[0]?.[0]).toMatchObject({
      where: { instanceId: "inst_1", isAgent: true, deletedAt: { not: null } },
    });
    expect(result.deletedAgents).toBe(2);
  });

  it("keep their flags out of Needs you", async () => {
    await caller.getNeedsYou();
    expect(mocks.flagFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        instanceId: "inst_1",
        resolvedAt: null,
        conversation: { deletedAt: null },
      },
    });
  });

  it("are listed for restore only from the caller's instance", async () => {
    const deletedAt = new Date("2026-11-01T00:00:00Z");
    mocks.conversationFindMany.mockResolvedValue([
      {
        id: "lena",
        title: "Lena",
        agentRole: null,
        agentColor: "pink",
        agentShape: "",
        deletedAt,
        deletedJobIds: ["hb"],
      },
    ]);
    const result = await caller.getDeletedAgents();
    expect(mocks.conversationFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: { instanceId: "inst_1", isAgent: true, deletedAt: { not: null } },
    });
    expect(result.agents[0]).toMatchObject({
      id: "lena",
      resumes: 1,
      purgeAt: new Date("2026-12-01T00:00:00Z"),
    });
  });
});

describe("deleteConversation", () => {
  it("refuses to hard-delete an agent", async () => {
    mocks.conversationFindFirst.mockResolvedValue({ id: "lena", isAgent: true });
    await expect(
      caller.deleteConversation({ id: "lena" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.jobFindMany).not.toHaveBeenCalled();
  });
});
