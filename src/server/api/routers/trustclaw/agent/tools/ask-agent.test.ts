import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RunAgentInput } from "~/server/workers/agent-runner";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  tryClaimRun: vi.fn(),
  markRunEnded: vi.fn(),
  runAgent: vi.fn(),
  recordAgentExchange: vi.fn(),
}));

vi.mock("~/server/clients/db", () => ({
  db: { conversation: { findMany: mocks.findMany } },
}));
vi.mock("../run-registry", () => ({
  tryClaimRun: mocks.tryClaimRun,
  markRunEnded: mocks.markRunEnded,
}));
vi.mock("~/server/workers/agent-runner", () => ({ runAgent: mocks.runAgent }));
vi.mock("../agent-exchange", () => ({
  recordAgentExchange: mocks.recordAgentExchange,
}));

import { createAskAgentTool } from "./ask-agent";

const self = { conversationId: "self", name: "Chief of staff" };
const sdr = {
  id: "c1",
  title: "SDR",
  personalityId: "p1",
  memoryBucket: "sales",
  lastMessageAt: new Date(),
  activeRunStartedAt: null,
};
const claimedAt = new Date("2026-11-10T00:00:00Z");

function ask(
  agent: string,
  message = "Who owns Acme?",
  context: Parameters<typeof createAskAgentTool>[1] = self,
) {
  const tool = createAskAgentTool("inst_1", context);
  if (!tool.execute) throw new Error("ask_agent has no execute");
  return tool.execute({ agent, message }, { toolCallId: "t", messages: [] });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.findMany.mockResolvedValue([sdr]);
  mocks.tryClaimRun.mockResolvedValue({
    controller: new AbortController(),
    claimedAt,
  });
  mocks.runAgent.mockResolvedValue({ conversationId: "c1", text: " Dana. " });
});

describe("ask_agent", () => {
  it("never offers this chat, a group, a deleted agent or another account's chats as targets", async () => {
    await ask("SDR");
    expect(mocks.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        instanceId: "inst_1",
        kind: "chat",
        id: { not: "self" },
        memberIds: { isEmpty: true },
        isQuick: false,
        deletedAt: null,
      },
    });
  });

  it("runs the other agent as a consult in its own thread and returns its answer", async () => {
    const result = await ask("sdr");

    expect(mocks.runAgent.mock.calls[0]?.[0]).toMatchObject({
      instanceId: "inst_1",
      conversationId: "c1",
      consult: { from: "Chief of staff", fromId: "self" },
      // Recall, and what turns memory off, go by the question without its tags.
      recallQuery: "Who owns Acme?",
    });
    const sent = mocks.runAgent.mock.calls[0]?.[0] as { userMessage: string };
    expect(sent.userMessage).toContain('<agent-message from="Chief of staff">');
    expect(result).toEqual({
      asked: true,
      agent: "SDR",
      agentId: "c1",
      personalityId: "p1",
      reply: "Dana.",
    });
    expect(mocks.markRunEnded).toHaveBeenCalledWith("c1", claimedAt);
  });

  it("keeps a room's ask out of the member's own thread", async () => {
    await ask("SDR", "Ship Friday?", {
      conversationId: "room",
      name: "Launch",
      room: true,
    });
    expect(mocks.runAgent.mock.calls[0]?.[0]).toMatchObject({
      conversationId: "c1",
      consult: { from: "Launch", hidden: true },
    });
  });

  it("leaves an ask from another agent in the answering thread", async () => {
    await ask("SDR");
    const sent = mocks.runAgent.mock.calls[0]?.[0] as {
      consult: { hidden?: boolean };
    };
    expect(sent.consult.hidden).toBeUndefined();
    expect(sent).not.toHaveProperty("memoryOff");
  });

  it("keeps the answer where the user's other agents can recall it", async () => {
    await ask("SDR");
    expect(mocks.recordAgentExchange).toHaveBeenCalledTimes(1);
    expect(mocks.recordAgentExchange.mock.calls[0]).toMatchObject([
      "inst_1",
      {
        kind: "consult",
        agent: { id: "c1", name: "SDR" },
        from: { id: "self", name: "Chief of staff" },
        question: "Who owns Acme?",
        answer: "Dana.",
      },
    ]);
  });

  it("keeps nothing when the request turned memory off, or nothing was answered", async () => {
    await ask("SDR", "Who owns Acme?", { ...self, remember: false });
    // The agent asked doesn't use or keep anything either.
    expect(mocks.runAgent.mock.calls[0]?.[0]).toMatchObject({
      memoryOff: true,
    });
    mocks.runAgent.mockResolvedValue({ conversationId: "c1", text: "  " });
    await ask("SDR");
    mocks.runAgent.mockRejectedValue(new Error("model down"));
    await ask("SDR");
    expect(mocks.recordAgentExchange).not.toHaveBeenCalled();
  });

  it("says when a space was read for the answer, and keeps it from other agents", async () => {
    const onSpaceRead = vi.fn();
    const asking = { ...self, onSpaceRead };
    expect(await ask("SDR", "Who owns Acme?", asking)).not.toHaveProperty(
      "readSpace",
    );
    expect(onSpaceRead).not.toHaveBeenCalled();
    mocks.recordAgentExchange.mockClear();
    mocks.runAgent.mockImplementation((input: RunAgentInput) => {
      input.onSpaceRead?.();
      return Promise.resolve({ conversationId: "c1", text: "Dana." });
    });
    expect(await ask("SDR", "Who owns Acme?", asking)).toMatchObject({
      reply: "Dana.",
      readSpace: true,
    });
    expect(onSpaceRead).toHaveBeenCalledTimes(1);
    expect(mocks.recordAgentExchange).not.toHaveBeenCalled();
  });

  it("does not start a run for an unknown agent", async () => {
    const result = await ask("Legal");
    expect(result).toMatchObject({ asked: false });
    expect(mocks.tryClaimRun).not.toHaveBeenCalled();
    expect(mocks.runAgent).not.toHaveBeenCalled();
  });

  it("reports a busy agent instead of running over it", async () => {
    mocks.tryClaimRun.mockResolvedValue(null);
    const result = await ask("SDR");
    expect(result).toMatchObject({ asked: false });
    expect(mocks.runAgent).not.toHaveBeenCalled();
  });

  it("releases the other agent's claim when its run fails", async () => {
    mocks.runAgent.mockRejectedValue(new Error("model down"));
    const result = await ask("SDR");
    expect(result).toEqual({
      asked: false,
      error: "SDR couldn't answer. Something went wrong. Please try again.",
    });
    expect(mocks.markRunEnded).toHaveBeenCalledWith("c1", claimedAt);
  });
});
