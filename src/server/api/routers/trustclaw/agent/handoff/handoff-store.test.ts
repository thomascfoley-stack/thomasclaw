import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class PrismaClientKnownRequestError extends Error {
    constructor(
      message: string,
      readonly code: string,
    ) {
      super(message);
    }
  }
  return {
    PrismaClientKnownRequestError,
    handoffCreate: vi.fn(),
    handoffUpdateMany: vi.fn(),
    handoffFindUnique: vi.fn(),
    handoffFindMany: vi.fn(),
    handoffUpdate: vi.fn(),
    messageCreate: vi.fn(),
    conversationUpdate: vi.fn(),
    instanceFindUnique: vi.fn(),
    recordAgentExchange: vi.fn(),
    readSpaceSinceAsked: vi.fn(),
  };
});

vi.mock("~/generated/prisma/client", () => ({
  Prisma: {
    PrismaClientKnownRequestError: mocks.PrismaClientKnownRequestError,
  },
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    agentHandoff: {
      create: mocks.handoffCreate,
      updateMany: mocks.handoffUpdateMany,
      findUnique: mocks.handoffFindUnique,
      findMany: mocks.handoffFindMany,
      update: mocks.handoffUpdate,
    },
    message: { create: mocks.messageCreate },
    conversation: { update: mocks.conversationUpdate },
    composioClawInstance: { findUnique: mocks.instanceFindUnique },
  },
}));
vi.mock("../agent-exchange", () => ({
  recordAgentExchange: mocks.recordAgentExchange,
}));

vi.mock("../space-read-since", () => ({
  READ_SPACE: { readSpace: true },
  readSpaceSinceAsked: mocks.readSpaceSinceAsked,
}));

import { HANDOFF_STALE_MS, STALE_HANDOFF_ERROR } from "./handoff";
import {
  finishHandoff,
  openHandoff,
  settleStaleHandoffs,
} from "./handoff-store";

const row = {
  instanceId: "inst_1",
  title: "Chase Acme",
  brief: "Chase the Acme invoice and report back.",
  fromConversationId: "from_1",
  toConversationId: "to_1",
  createdAt: new Date("2026-11-10T11:00:00Z"),
  from: { title: "Chief of staff", instanceId: "inst_1" },
  to: { title: "Finance", instanceId: "inst_1" },
};
const now = new Date("2026-11-10T12:00:00Z");

beforeEach(() => {
  vi.resetAllMocks();
  mocks.handoffUpdateMany.mockResolvedValue({ count: 1 });
  mocks.handoffFindUnique.mockResolvedValue(row);
  mocks.handoffUpdate.mockResolvedValue({});
  mocks.messageCreate.mockResolvedValue({});
  mocks.conversationUpdate.mockResolvedValue({});
  mocks.instanceFindUnique.mockResolvedValue({ incognitoMode: false });
  mocks.readSpaceSinceAsked.mockResolvedValue(false);
});

describe("openHandoff", () => {
  const input = {
    instanceId: "inst_1",
    fromConversationId: "from_1",
    toConversationId: "to_1",
    title: "Chase Acme",
    brief: "  Chase it.  ",
  };

  it("files the handoff under the account and both agents", async () => {
    mocks.handoffCreate.mockResolvedValue({ id: "h1" });
    await expect(openHandoff(input)).resolves.toEqual({ id: "h1" });
    expect(mocks.handoffCreate.mock.calls[0]?.[0]).toMatchObject({
      data: {
        instanceId: "inst_1",
        fromConversationId: "from_1",
        toConversationId: "to_1",
        brief: "Chase it.",
      },
    });
  });

  it("returns null when the agent already has an open handoff", async () => {
    mocks.handoffCreate.mockRejectedValue(
      new mocks.PrismaClientKnownRequestError("unique", "P2002"),
    );
    await expect(openHandoff(input)).resolves.toBeNull();
  });

  it("lets any other database error through", async () => {
    mocks.handoffCreate.mockRejectedValue(new Error("connection lost"));
    await expect(openHandoff(input)).rejects.toThrow("connection lost");
  });
});

describe("finishHandoff", () => {
  it("closes only an open handoff and posts the result into the delegator's thread", async () => {
    const closed = await finishHandoff(
      "h1",
      { status: "done", summary: "Paid on the 3rd." },
      { now },
    );

    expect(closed).toBe(true);
    expect(mocks.handoffUpdateMany.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "h1", status: { in: ["queued", "running"] } },
      data: { status: "done", resultSummary: "Paid on the 3rd.", error: null },
    });
    expect(mocks.messageCreate).toHaveBeenCalledTimes(1);
    expect(mocks.messageCreate.mock.calls[0]?.[0]).toMatchObject({
      data: {
        instanceId: "inst_1",
        conversationId: "from_1",
        role: "assistant",
        content: [
          {
            type: "text",
            text: '**Finance finished the handoff "Chase Acme".**\n\nPaid on the 3rd.',
          },
        ],
      },
    });
    expect(mocks.handoffUpdate.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "h1" },
      data: { reportedAt: now },
    });
  });

  it("does nothing the second time", async () => {
    mocks.handoffUpdateMany.mockResolvedValue({ count: 0 });
    await expect(
      finishHandoff("h1", { status: "done", summary: "Again." }),
    ).resolves.toBe(false);
    expect(mocks.handoffFindUnique).not.toHaveBeenCalled();
    expect(mocks.messageCreate).not.toHaveBeenCalled();
  });

  it.each([
    ["the delegating", { from: { title: "X", instanceId: "inst_2" } }],
    ["the receiving", { to: { title: "X", instanceId: "inst_2" } }],
  ])(
    "never posts when %s agent is another account's chat",
    async (_which, over) => {
      mocks.handoffFindUnique.mockResolvedValue({ ...row, ...over });
      await expect(
        finishHandoff("h1", { status: "done", summary: "Paid." }),
      ).resolves.toBe(false);
      expect(mocks.messageCreate).not.toHaveBeenCalled();
      expect(mocks.recordAgentExchange).not.toHaveBeenCalled();
    },
  );

  it("remembers a finished handoff as what the receiving agent concluded", async () => {
    await finishHandoff("h1", { status: "done", summary: "Paid." }, { now });
    expect(mocks.recordAgentExchange).toHaveBeenCalledWith("inst_1", {
      kind: "handoff",
      key: "hh1",
      agent: { id: "to_1", name: "Finance" },
      from: { id: "from_1", name: "Chief of staff" },
      question: row.brief,
      answer: "Paid.",
      at: now,
    });
  });

  it("keeps nothing in memory for a failed handoff or in incognito", async () => {
    await finishHandoff("h1", { status: "failed", error: "No key." });
    expect(mocks.handoffUpdateMany.mock.calls[0]?.[0]).toMatchObject({
      data: { status: "failed", resultSummary: null, error: "No key." },
    });
    expect(mocks.messageCreate).toHaveBeenCalledTimes(1);
    expect(mocks.recordAgentExchange).not.toHaveBeenCalled();

    mocks.instanceFindUnique.mockResolvedValue({ incognitoMode: true });
    await finishHandoff("h1", { status: "done", summary: "Paid." });
    expect(mocks.recordAgentExchange).not.toHaveBeenCalled();
  });

  it("keeps nothing of a handoff from a request with memory turned off", async () => {
    await finishHandoff(
      "h1",
      { status: "done", summary: "Paid." },
      { memoryOff: true },
    );
    expect(mocks.messageCreate.mock.calls[0]?.[0]).toMatchObject({
      data: { conversationId: "from_1", memoryOff: true },
    });
    expect(mocks.recordAgentExchange).not.toHaveBeenCalled();
  });

  it.each([
    ["a space was read for it", () => Promise.resolve(true)],
    ["that can't be told", () => Promise.reject(new Error("timeout"))],
  ])(
    "marks the report, and keeps it from other agents, when %s",
    async (_why, read) => {
      mocks.readSpaceSinceAsked.mockImplementation(read);
      await finishHandoff("h1", { status: "done", summary: "Paid." });
      expect(mocks.readSpaceSinceAsked).toHaveBeenCalledWith(["to_1"], {
        from: [{ chat: "from_1", at: row.createdAt }],
        until: row.createdAt,
      });
      expect(mocks.messageCreate.mock.calls[0]?.[0]).toMatchObject({
        data: { content: [{ type: "text", readSpace: true }] },
      });
      expect(mocks.recordAgentExchange).not.toHaveBeenCalled();
    },
  );
});

describe("settleStaleHandoffs", () => {
  it("fails open handoffs of this account that nothing touched for the window", async () => {
    mocks.handoffFindMany.mockResolvedValue([{ id: "h1" }, { id: "h2" }]);

    const settled = await settleStaleHandoffs(
      { instanceId: "inst_1", toConversationId: "to_1" },
      now,
    );

    expect(settled).toBe(2);
    expect(mocks.handoffFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        instanceId: "inst_1",
        toConversationId: "to_1",
        status: { in: ["queued", "running"] },
        updatedAt: { lt: new Date(now.getTime() - HANDOFF_STALE_MS) },
      },
    });
    expect(mocks.handoffUpdateMany.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "h1" },
      data: { status: "failed", error: STALE_HANDOFF_ERROR },
    });
  });
});
