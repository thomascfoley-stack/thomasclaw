import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  conversationFindMany: vi.fn(),
  handoffFindUnique: vi.fn(),
  openHandoff: vi.fn(),
  finishHandoff: vi.fn(),
  settleStaleHandoffs: vi.fn(),
  requestHandoffRun: vi.fn(),
}));

vi.mock("~/server/clients/db", () => ({
  db: {
    conversation: { findMany: mocks.conversationFindMany },
    agentHandoff: { findUnique: mocks.handoffFindUnique },
  },
}));
vi.mock("../handoff/handoff-store", () => ({
  openHandoff: mocks.openHandoff,
  finishHandoff: mocks.finishHandoff,
  settleStaleHandoffs: mocks.settleStaleHandoffs,
}));
vi.mock("../handoff/dispatch", () => ({
  requestHandoffRun: mocks.requestHandoffRun,
}));

import { MAX_HANDOFFS_PER_RUN } from "../handoff/handoff";
import { createDelegateToAgentTool } from "./delegate-to-agent";

const self = { conversationId: "self", name: "Chief of staff" };
const finance = { id: "c1", title: "Finance", activeRunStartedAt: null };
const legal = { id: "c2", title: "Legal", activeRunStartedAt: null };
const ops = { id: "c3", title: "Ops", activeRunStartedAt: null };
const research = { id: "c4", title: "Research", activeRunStartedAt: null };

function tool(remember = true) {
  const created = createDelegateToAgentTool("inst_1", { ...self, remember });
  const execute = created.execute;
  if (!execute) throw new Error("delegate_to_agent has no execute");
  return (agent: string, task = "Chase the Acme invoice.", title?: string) =>
    execute({ agent, task, title }, { toolCallId: "t", messages: [] });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.conversationFindMany.mockResolvedValue([finance, legal, ops, research]);
  mocks.settleStaleHandoffs.mockResolvedValue(0);
  mocks.openHandoff.mockResolvedValue({ id: "h1" });
  mocks.requestHandoffRun.mockResolvedValue("dispatched");
  mocks.finishHandoff.mockResolvedValue(true);
});

describe("delegate_to_agent", () => {
  it("only offers this account's live named agents, never this chat, a room, the quick chat or a deleted agent", async () => {
    await tool()("Finance");
    expect(mocks.conversationFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        instanceId: "inst_1",
        kind: "chat",
        isAgent: true,
        deletedAt: null,
        id: { not: "self" },
        memberIds: { isEmpty: true },
        isQuick: false,
      },
    });
  });

  it("records the handoff and starts the other agent's run in the background", async () => {
    const result = await tool()("finance", "Chase the Acme invoice.", "Acme");

    expect(mocks.openHandoff).toHaveBeenCalledWith({
      instanceId: "inst_1",
      fromConversationId: "self",
      toConversationId: "c1",
      title: "Acme",
      brief: "Chase the Acme invoice.",
    });
    expect(mocks.requestHandoffRun).toHaveBeenCalledWith({
      handoffId: "h1",
      segment: 1,
    });
    expect(result).toMatchObject({
      delegated: true,
      handoffId: "h1",
      agent: "Finance",
      agentId: "c1",
      title: "Acme",
      status: "queued",
    });
  });

  it("turns memory off for the work when the request did", async () => {
    await tool(false)("Finance");
    expect(mocks.requestHandoffRun).toHaveBeenCalledWith({
      handoffId: "h1",
      segment: 1,
      memoryOff: true,
    });
  });

  it("hands nothing to an unknown or ambiguous agent", async () => {
    mocks.conversationFindMany.mockResolvedValue([
      finance,
      { ...legal, title: "Finance ops" },
    ]);
    const delegate = tool();
    expect(await delegate("Marketing")).toMatchObject({ delegated: false });
    expect(await delegate("fin")).toMatchObject({ delegated: false });
    expect(mocks.openHandoff).not.toHaveBeenCalled();
    expect(mocks.requestHandoffRun).not.toHaveBeenCalled();
  });

  it("doesn't run over an agent that is busy", async () => {
    mocks.conversationFindMany.mockResolvedValue([
      { ...finance, activeRunStartedAt: new Date() },
    ]);
    const result = await tool()("Finance");
    expect(result).toMatchObject({ delegated: false });
    expect(mocks.openHandoff).not.toHaveBeenCalled();
  });

  it("gives an agent one handoff at a time", async () => {
    mocks.openHandoff.mockResolvedValue(null);
    const result = await tool()("Finance");
    expect(result).toMatchObject({ delegated: false });
    expect(mocks.requestHandoffRun).not.toHaveBeenCalled();
  });

  it("clears a dead handoff out of the agent's way before checking", async () => {
    await tool()("Finance");
    expect(mocks.settleStaleHandoffs).toHaveBeenCalledWith({
      instanceId: "inst_1",
      toConversationId: "c1",
    });
    expect(
      mocks.settleStaleHandoffs.mock.invocationCallOrder[0] ?? 0,
    ).toBeLessThan(mocks.openHandoff.mock.invocationCallOrder[0] ?? 0);
  });

  it(`stops after ${MAX_HANDOFFS_PER_RUN} handoffs in one run`, async () => {
    const delegate = tool();
    for (const name of ["Finance", "Legal", "Ops"]) {
      expect(await delegate(name)).toMatchObject({ delegated: true });
    }
    expect(await delegate("Research")).toMatchObject({ delegated: false });
    expect(mocks.openHandoff).toHaveBeenCalledTimes(MAX_HANDOFFS_PER_RUN);

    // The cap is per run: the next run's tool starts from zero.
    expect(await tool()("Research")).toMatchObject({ delegated: true });
  });

  it("closes the handoff as failed when its run couldn't be started", async () => {
    mocks.requestHandoffRun.mockResolvedValue("failed");
    mocks.handoffFindUnique.mockResolvedValue({ status: "queued" });

    const result = await tool()("Finance");

    expect(result).toMatchObject({ delegated: false });
    expect(mocks.finishHandoff).toHaveBeenCalledWith(
      "h1",
      { status: "failed", error: "The handoff couldn't be started." },
      { memoryOff: false },
    );
  });

  it("reports a handoff the route refused as not delegated", async () => {
    mocks.requestHandoffRun.mockResolvedValue("refused");
    mocks.handoffFindUnique.mockResolvedValue({ status: "failed" });
    expect(await tool()("Finance")).toMatchObject({ delegated: false });
    expect(mocks.finishHandoff).not.toHaveBeenCalled();
  });

  it("trusts a run that started despite a request that timed out", async () => {
    mocks.requestHandoffRun.mockResolvedValue("failed");
    mocks.handoffFindUnique.mockResolvedValue({ status: "running" });
    expect(await tool()("Finance")).toMatchObject({ delegated: true });
    expect(mocks.finishHandoff).not.toHaveBeenCalled();
  });

  it("answers with an error instead of throwing when the ledger fails", async () => {
    mocks.openHandoff.mockRejectedValue(new Error("relation does not exist"));
    expect(await tool()("Finance")).toMatchObject({ delegated: false });
  });
});
