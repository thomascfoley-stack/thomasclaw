import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  conversationFindFirst: vi.fn(),
  cronFindMany: vi.fn(),
  flagFindMany: vi.fn(),
  handoffFindMany: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.instanceFindUnique },
    conversation: { findFirst: mocks.conversationFindFirst },
    cronJob: { findMany: mocks.cronFindMany },
    agentFlag: { findMany: mocks.flagFindMany },
    agentHandoff: { findMany: mocks.handoffFindMany },
  },
}));

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { getAgentWork } from "./getAgentWork";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const caller = createCallerFactory(router({ getAgentWork }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

const handoff = (over: object) => ({
  id: "h1",
  title: "Chase Acme",
  brief: "Chase the Acme invoice.",
  status: "done",
  resultSummary: "Paid.",
  error: null,
  createdAt: new Date(),
  startedAt: new Date(),
  finishedAt: new Date(),
  updatedAt: new Date(),
  from: { id: "c1", title: "Finance" },
  to: { id: "c2", title: "Legal" },
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.instanceFindUnique.mockResolvedValue({ id: "inst_1" });
  mocks.conversationFindFirst.mockResolvedValue({ id: "c1" });
  mocks.cronFindMany.mockResolvedValue([]);
  mocks.flagFindMany.mockResolvedValue([]);
  mocks.handoffFindMany.mockResolvedValue([]);
});

describe("getAgentWork", () => {
  it("shows nothing of a chat that isn't the caller's", async () => {
    mocks.conversationFindFirst.mockResolvedValue(null);

    const work = await caller.getAgentWork({ conversationId: "c_other" });

    expect(mocks.conversationFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "c_other", instanceId: "inst_1" },
    });
    expect(work).toEqual({
      heartbeat: null,
      flags: [],
      jobs: [],
      handoffs: [],
    });
    expect(mocks.handoffFindMany).not.toHaveBeenCalled();
    expect(mocks.cronFindMany).not.toHaveBeenCalled();
  });

  it("lists handoffs in both directions, inside the caller's account", async () => {
    mocks.handoffFindMany.mockResolvedValue([
      handoff({}),
      handoff({
        id: "h2",
        status: "running",
        from: { id: "c3", title: "Chief of staff" },
        to: { id: "c1", title: "Finance" },
      }),
    ]);

    const work = await caller.getAgentWork({ conversationId: "c1" });

    expect(mocks.handoffFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        instanceId: "inst_1",
        OR: [{ fromConversationId: "c1" }, { toConversationId: "c1" }],
      },
    });
    expect(work.handoffs).toMatchObject([
      { id: "h1", direction: "given", status: "done" },
      { id: "h2", direction: "received", status: "running" },
    ]);
  });

  it("still shows the rest when the handoff ledger can't be read", async () => {
    mocks.handoffFindMany.mockRejectedValue(new Error("relation missing"));
    const work = await caller.getAgentWork({ conversationId: "c1" });
    expect(work.handoffs).toEqual([]);
    expect(work.flags).toEqual([]);
  });
});
