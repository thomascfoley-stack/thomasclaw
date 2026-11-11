import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  handoffFindUnique: vi.fn(),
  handoffUpdateMany: vi.fn(),
  conversationFindUnique: vi.fn(),
  tryClaimRun: vi.fn(),
  handOffRun: vi.fn(),
  markRunEnded: vi.fn(),
  releaseLocalController: vi.fn(),
  isRunStopMarked: vi.fn(),
  prepareAgentRun: vi.fn(),
  generateSegment: vi.fn(),
  requestHandoffRun: vi.fn(),
  finishHandoff: vi.fn(),
  closeMcp: vi.fn(),
}));

vi.mock("~/server/clients/db", () => ({
  db: {
    agentHandoff: {
      findUnique: mocks.handoffFindUnique,
      updateMany: mocks.handoffUpdateMany,
    },
    conversation: { findUnique: mocks.conversationFindUnique },
  },
}));
vi.mock("../run-registry", () => ({
  tryClaimRun: mocks.tryClaimRun,
  handOffRun: mocks.handOffRun,
  markRunEnded: mocks.markRunEnded,
  releaseLocalController: mocks.releaseLocalController,
  isRunStopMarked: mocks.isRunStopMarked,
}));
vi.mock("../setup", () => ({ prepareAgentRun: mocks.prepareAgentRun }));
vi.mock("../generate-segment", () => ({
  generateSegment: mocks.generateSegment,
}));
vi.mock("./dispatch", () => ({ requestHandoffRun: mocks.requestHandoffRun }));
vi.mock("./handoff-store", () => ({ finishHandoff: mocks.finishHandoff }));

import { CONTINUE_PROMPT, SEGMENT_NOTICES } from "../run-segments";
import { startHandoffSegment } from "./run-handoff";

const claimedAt = new Date("2026-11-10T12:00:00Z");
const previous = new Date("2026-11-10T11:56:00Z");
const handoff = {
  id: "h1",
  instanceId: "inst_1",
  status: "queued",
  brief: "Chase the Acme invoice.",
  toConversationId: "to_1",
  from: { title: "Chief of staff", instanceId: "inst_1" },
  to: { title: "Finance", instanceId: "inst_1", deletedAt: null },
};
const done = {
  end: { kind: "done" },
  errorMessage: null,
  stopped: false,
  text: "Paid on the 3rd.",
};

function first() {
  return startHandoffSegment({ handoffId: "h1", segment: 1 }, Date.now());
}
function second() {
  return startHandoffSegment(
    { handoffId: "h1", segment: 2, claimedAt: previous.toISOString() },
    Date.now(),
  );
}
async function run(start: Awaited<ReturnType<typeof startHandoffSegment>>) {
  if (start.kind !== "run") throw new Error(`expected a run, got ${start.kind}`);
  await start.run();
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.handoffFindUnique.mockResolvedValue(handoff);
  mocks.handoffUpdateMany.mockResolvedValue({ count: 1 });
  mocks.tryClaimRun.mockResolvedValue({
    controller: new AbortController(),
    claimedAt,
  });
  mocks.handOffRun.mockResolvedValue({
    controller: new AbortController(),
    claimedAt,
  });
  mocks.isRunStopMarked.mockResolvedValue(false);
  mocks.closeMcp.mockResolvedValue(undefined);
  mocks.prepareAgentRun.mockResolvedValue({
    status: "ready",
    result: {
      agent: {},
      messages: [],
      conversationId: "to_1",
      closeMcp: mocks.closeMcp,
      assistantMessageId: "m1",
      canResume: true,
    },
  });
  mocks.generateSegment.mockResolvedValue(done);
  mocks.finishHandoff.mockResolvedValue(true);
  mocks.requestHandoffRun.mockResolvedValue("dispatched");
});

describe("startHandoffSegment", () => {
  it("refuses a handoff that doesn't exist", async () => {
    mocks.handoffFindUnique.mockResolvedValue(null);
    await expect(first()).resolves.toEqual({ kind: "not_found" });
    expect(mocks.tryClaimRun).not.toHaveBeenCalled();
  });

  it.each([
    ["delegating", { from: { title: "X", instanceId: "inst_2" } }],
    ["receiving", { to: { title: "X", instanceId: "inst_2", deletedAt: null } }],
  ])(
    "refuses to run when the %s agent belongs to another account",
    async (_which, over) => {
      mocks.handoffFindUnique.mockResolvedValue({ ...handoff, ...over });
      await expect(first()).resolves.toEqual({ kind: "not_found" });
      expect(mocks.tryClaimRun).not.toHaveBeenCalled();
      expect(mocks.prepareAgentRun).not.toHaveBeenCalled();
    },
  );

  it("ends the handoff instead of running a deleted agent", async () => {
    mocks.handoffFindUnique.mockResolvedValue({
      ...handoff,
      to: { ...handoff.to, deletedAt: new Date() },
    });
    await expect(first()).resolves.toEqual({ kind: "closed" });
    expect(mocks.finishHandoff).toHaveBeenCalledWith("h1", {
      status: "failed",
      error: "Finance was deleted before it could finish.",
    });
    expect(mocks.tryClaimRun).not.toHaveBeenCalled();
    expect(mocks.prepareAgentRun).not.toHaveBeenCalled();
  });

  it("does nothing for a handoff that is already closed", async () => {
    mocks.handoffFindUnique.mockResolvedValue({ ...handoff, status: "done" });
    await expect(first()).resolves.toEqual({ kind: "closed" });
    expect(mocks.tryClaimRun).not.toHaveBeenCalled();
  });

  it("takes the receiving agent's run slot and marks the handoff running", async () => {
    const start = await first();
    expect(start.kind).toBe("run");
    expect(mocks.tryClaimRun).toHaveBeenCalledWith("to_1");
    expect(mocks.handoffUpdateMany.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "h1", status: "queued" },
      data: { status: "running" },
    });
  });

  it("fails the handoff instead of running over a busy agent", async () => {
    mocks.tryClaimRun.mockResolvedValue(null);
    await expect(first()).resolves.toEqual({ kind: "closed" });
    expect(mocks.finishHandoff).toHaveBeenCalledWith("h1", {
      status: "failed",
      error: "Finance was busy with another run.",
    });
  });

  it("starts the first segment once: a repeated delivery is refused", async () => {
    mocks.handoffFindUnique.mockResolvedValue({ ...handoff, status: "running" });
    await expect(first()).resolves.toEqual({ kind: "taken" });
    expect(mocks.tryClaimRun).not.toHaveBeenCalled();

    // Lost the race between the read and the transition: give the slot back.
    mocks.handoffFindUnique.mockResolvedValue(handoff);
    mocks.handoffUpdateMany.mockResolvedValue({ count: 0 });
    await expect(first()).resolves.toEqual({ kind: "taken" });
    expect(mocks.markRunEnded).toHaveBeenCalledWith("to_1", claimedAt);
  });

  it("continues only from the previous segment's claim", async () => {
    mocks.handoffFindUnique.mockResolvedValue({ ...handoff, status: "running" });
    const start = await second();
    expect(start.kind).toBe("run");
    expect(mocks.handOffRun).toHaveBeenCalledWith("to_1", previous);
    expect(mocks.tryClaimRun).not.toHaveBeenCalled();

    mocks.handOffRun.mockResolvedValue(null);
    await expect(second()).resolves.toEqual({ kind: "taken" });

    await expect(
      startHandoffSegment({ handoffId: "h1", segment: 2 }, Date.now()),
    ).resolves.toEqual({ kind: "taken" });
  });
});

describe("a delegated run", () => {
  it("does the work in the receiving agent's own thread, as a handoff", async () => {
    await run(await first());

    const prepared = mocks.prepareAgentRun.mock.calls[0]?.[0] as {
      userMessage: string;
    };
    expect(prepared).toMatchObject({
      instanceId: "inst_1",
      conversationId: "to_1",
      handoff: { id: "h1", from: "Chief of staff" },
      recallQuery: "Chase the Acme invoice.",
    });
    expect(prepared).not.toHaveProperty("consult");
    expect(prepared.userMessage).toBe(
      '<agent-handoff from="Chief of staff">\nChase the Acme invoice.\n</agent-handoff>',
    );
  });

  it("closes the handoff with the report and releases the run slot", async () => {
    await run(await first());
    expect(mocks.finishHandoff).toHaveBeenCalledWith("h1", {
      status: "done",
      summary: "Paid on the 3rd.",
    });
    expect(mocks.markRunEnded).toHaveBeenCalledWith("to_1", claimedAt);
    expect(mocks.closeMcp).toHaveBeenCalled();
  });

  it("hands a long run to the next segment and keeps the slot", async () => {
    mocks.generateSegment.mockResolvedValue({
      ...done,
      end: { kind: "continue" },
    });
    await run(await first());

    expect(mocks.requestHandoffRun).toHaveBeenCalledWith({
      handoffId: "h1",
      segment: 2,
      claimedAt: claimedAt.toISOString(),
    });
    expect(mocks.finishHandoff).not.toHaveBeenCalled();
    expect(mocks.markRunEnded).not.toHaveBeenCalled();
    expect(mocks.releaseLocalController).toHaveBeenCalled();
  });

  it("resumes a later segment from the hidden continuation prompt", async () => {
    mocks.handoffFindUnique.mockResolvedValue({ ...handoff, status: "running" });
    await run(await second());
    expect(mocks.prepareAgentRun.mock.calls[0]?.[0]).toMatchObject({
      conversationId: "to_1",
      handoff: { id: "h1", from: "Chief of staff" },
      userMessage: CONTINUE_PROMPT,
      userMessageType: "hidden",
    });
  });

  it("fails the handoff when the next segment can't be started", async () => {
    mocks.generateSegment.mockResolvedValue({
      ...done,
      end: { kind: "continue" },
    });
    mocks.requestHandoffRun.mockResolvedValue("failed");
    mocks.conversationFindUnique.mockResolvedValue({
      activeRunStartedAt: claimedAt,
    });
    await run(await first());

    expect(mocks.finishHandoff).toHaveBeenCalledWith("h1", {
      status: "failed",
      error: SEGMENT_NOTICES.handoffFailed,
    });
    expect(mocks.markRunEnded).toHaveBeenCalledWith("to_1", claimedAt);
  });

  it("trusts a moved claim over a request that timed out", async () => {
    mocks.generateSegment.mockResolvedValue({
      ...done,
      end: { kind: "continue" },
    });
    mocks.requestHandoffRun.mockResolvedValue("failed");
    mocks.conversationFindUnique.mockResolvedValue({
      activeRunStartedAt: new Date(claimedAt.getTime() + 5_000),
    });
    await run(await first());

    expect(mocks.finishHandoff).not.toHaveBeenCalled();
    expect(mocks.markRunEnded).not.toHaveBeenCalled();
  });

  it("reports a run that couldn't even start", async () => {
    mocks.prepareAgentRun.mockRejectedValue(
      new Error("Add your Anthropic API key in Settings to start chatting."),
    );
    await run(await first());

    expect(mocks.finishHandoff.mock.calls[0]?.[1]).toMatchObject({
      status: "failed",
    });
    expect(mocks.markRunEnded).toHaveBeenCalledWith("to_1", claimedAt);
  });

  it("records a run the user stopped as stopped, not done", async () => {
    mocks.generateSegment.mockResolvedValue({ ...done, stopped: true });
    await run(await first());
    expect(mocks.finishHandoff).toHaveBeenCalledWith("h1", {
      status: "stopped",
    });
  });
});
