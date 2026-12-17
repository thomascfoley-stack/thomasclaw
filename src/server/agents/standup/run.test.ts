import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  conversationFindMany: vi.fn(),
  conversationUpdate: vi.fn(),
  runFindFirst: vi.fn(),
  runFindMany: vi.fn(),
  jobFindMany: vi.fn(),
  flagFindMany: vi.fn(),
  flagFindFirst: vi.fn(),
  flagCreate: vi.fn(),
  messageCreate: vi.fn(),
  syncStandupRoom: vi.fn(),
  askForStandup: vi.fn(),
  resolveAgentModel: vi.fn(),
  ingest: vi.fn(),
}));

vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.instanceFindUnique },
    conversation: {
      findMany: mocks.conversationFindMany,
      update: mocks.conversationUpdate,
    },
    cronRun: { findFirst: mocks.runFindFirst, findMany: mocks.runFindMany },
    cronJob: { findMany: mocks.jobFindMany },
    agentFlag: {
      findMany: mocks.flagFindMany,
      findFirst: mocks.flagFindFirst,
      create: mocks.flagCreate,
    },
    message: { create: mocks.messageCreate },
  },
}));
vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => true,
  hydraCollectionFor: (id: string) => id,
  hydraIngestTextDocument: mocks.ingest,
}));
vi.mock("~/server/api/routers/trustclaw/agent/resolve-model", () => ({
  resolveAgentModel: mocks.resolveAgentModel,
}));
vi.mock("./room", () => ({ syncStandupRoom: mocks.syncStandupRoom }));
vi.mock("./ask", () => ({ askForStandup: mocks.askForStandup }));

import { runStandup } from "./run";

const now = new Date("2026-11-17T16:30:00.000Z");
const agent = (id: string, title: string, lastMessageAt: string) => ({
  id,
  title,
  agentRole: null,
  agentInstructions: null,
  lastMessageAt: new Date(lastMessageAt),
});

type MessageCreate = { data: { conversationId: string; content: Array<{ text: string }> } };
const posted = () =>
  (mocks.messageCreate.mock.calls[0] as [MessageCreate])[0].data;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.instanceFindUnique.mockResolvedValue({
    user: { name: "Thomas Example", timezone: "America/Los_Angeles" },
  });
  mocks.syncStandupRoom.mockResolvedValue({ id: "room_1" });
  mocks.runFindFirst.mockResolvedValue(null);
  mocks.runFindMany.mockResolvedValue([]);
  mocks.jobFindMany.mockResolvedValue([]);
  mocks.flagFindMany.mockResolvedValue([]);
  mocks.flagFindFirst.mockResolvedValue(null);
  mocks.flagCreate.mockResolvedValue({ id: "flag_1" });
  mocks.messageCreate.mockResolvedValue({ id: "msg_1" });
  mocks.conversationUpdate.mockResolvedValue({});
  mocks.ingest.mockResolvedValue({});
});

describe("runStandup", () => {
  it("does nothing without agents", async () => {
    mocks.conversationFindMany.mockResolvedValue([]);
    const result = await runStandup({ instanceId: "inst_1", deadlineAt: Date.now() + 200_000, now });
    expect(result.summary).toBe("No agents yet, so no standup.");
    expect(mocks.syncStandupRoom).not.toHaveBeenCalled();
    expect(mocks.messageCreate).not.toHaveBeenCalled();
  });

  it("says what to add instead of posting when there is no AI key", async () => {
    mocks.conversationFindMany.mockResolvedValue([
      agent("a_lena", "Lena", "2026-11-16T20:00:00Z"),
    ]);
    mocks.resolveAgentModel.mockRejectedValue(
      new Error("Add an AI key in Settings to start chatting."),
    );
    await expect(
      runStandup({ instanceId: "inst_1", deadlineAt: Date.now() + 200_000, now }),
    ).rejects.toThrow("Add an AI key in Settings");
    expect(mocks.syncStandupRoom).not.toHaveBeenCalled();
    expect(mocks.askForStandup).not.toHaveBeenCalled();
    expect(mocks.messageCreate).not.toHaveBeenCalled();
  });

  it("posts one message with a section per agent and flags what they need", async () => {
    mocks.conversationFindMany.mockResolvedValue([
      agent("a_lena", "Lena", "2026-11-16T20:00:00Z"),
      agent("a_max", "Max", "2026-11-16T20:00:00Z"),
      agent("a_old", "Old", "2026-09-01T20:00:00Z"),
      agent("a_rae", "Rae", "2026-11-16T20:00:00Z"),
    ]);
    mocks.askForStandup.mockImplementation(
      ({ agent: asked }: { agent: { id: string } }) => {
        if (asked.id === "a_lena") {
          return Promise.resolve({
            kind: "answered",
            text: "DONE: Cleared the inbox.\nTODAY: Prep the board deck.\nNEEDS: Approve the offsite budget",
            inputTokens: 9000,
            outputTokens: 120,
          });
        }
        if (asked.id === "a_max") return Promise.resolve({ kind: "busy" });
        return Promise.reject(new Error("No Composio key set\nstack"));
      },
    );

    const result = await runStandup({ instanceId: "inst_1", deadlineAt: Date.now() + 200_000, now });

    // The dormant agent gets its line without a model call.
    expect(mocks.askForStandup).toHaveBeenCalledTimes(3);
    expect(mocks.syncStandupRoom).toHaveBeenCalledWith("inst_1", { create: true });
    expect(mocks.messageCreate).toHaveBeenCalledTimes(1);
    expect(posted().conversationId).toBe("room_1");
    expect(posted().content[0]?.text).toBe(
      [
        "**Standup · Tuesday, Nov 17**",
        "### Lena\n- **Since the last standup:** Cleared the inbox.\n- **Today:** Prep the board deck.\n- **Needs from you:** Approve the offsite budget",
        "### Max\nDidn't report: busy with another run.",
        "### Old\nNothing to report.",
        "### Rae\nDidn't report: No Composio key set.",
      ].join("\n\n"),
    );
    expect(mocks.flagCreate).toHaveBeenCalledTimes(1);
    expect(mocks.flagCreate.mock.calls[0]?.[0]).toMatchObject({
      data: {
        instanceId: "inst_1",
        conversationId: "a_lena",
        title: "Approve the offsite budget",
      },
    });
    expect(result).toEqual({
      summary:
        "Standup 2026-11-17: 1 reported, 1 had nothing, 2 didn't report, 1 new flag.",
      inputTokens: 9000,
      outputTokens: 120,
    });
  });

  it.each([true, false])(
    "marks the post, and keeps it from memory, only when a space was read for it (%s)",
    async (read) => {
      mocks.conversationFindMany.mockResolvedValue([
        agent("a_lena", "Lena", "2026-11-16T20:00:00Z"),
      ]);
      mocks.askForStandup.mockImplementation(
        ({ onSpaceRead }: { onSpaceRead: () => void }) => {
          if (read) onSpaceRead();
          return Promise.resolve({ kind: "answered", text: "DONE: Read the rota." });
        },
      );
      await runStandup({ instanceId: "inst_1", deadlineAt: Date.now() + 200_000, now });
      expect("readSpace" in posted().content[0]!).toBe(read);
      expect(mocks.ingest).toHaveBeenCalledTimes(read ? 0 : 1);
    },
  );

  it("doesn't raise a flag that is already open", async () => {
    mocks.conversationFindMany.mockResolvedValue([
      agent("a_lena", "Lena", "2026-11-16T20:00:00Z"),
    ]);
    mocks.flagFindFirst.mockResolvedValue({ id: "flag_open" });
    mocks.askForStandup.mockResolvedValue({
      kind: "answered",
      text: "DONE: x\nTODAY: y\nNEEDS: Approve the offsite budget",
      inputTokens: 1,
      outputTokens: 1,
    });
    const result = await runStandup({ instanceId: "inst_1", deadlineAt: Date.now() + 200_000, now });
    expect(mocks.flagCreate).not.toHaveBeenCalled();
    expect(result.summary).toContain("0 new flags");
  });

  it("asks from the previous standup and grounds each agent in its own runs", async () => {
    mocks.conversationFindMany.mockResolvedValue([
      agent("a_lena", "Lena", "2026-09-01T20:00:00Z"),
    ]);
    const previous = new Date("2026-11-16T16:30:00.000Z");
    mocks.runFindFirst.mockResolvedValue({ startedAt: previous });
    mocks.jobFindMany.mockResolvedValue([
      { id: "job_1", conversationId: "a_lena", enabled: true },
    ]);
    mocks.runFindMany.mockResolvedValue([
      { jobId: "job_1", status: "succeeded" },
      { jobId: "job_1", status: "failed" },
    ]);
    mocks.askForStandup.mockResolvedValue({
      kind: "answered",
      text: "NOTHING_TO_REPORT",
      inputTokens: 5,
      outputTokens: 1,
    });
    await runStandup({ instanceId: "inst_1", deadlineAt: Date.now() + 200_000, now });
    const call = mocks.askForStandup.mock.calls[0]?.[0] as { since: Date; prompt: string };
    expect(call.since).toBe(previous);
    expect(call.prompt).toContain("ran 2 times, 1 of them failed");
    expect(call.prompt).toContain("Thomas reads every agent's update");
    expect(posted().content[0]?.text).toContain("### Lena\nNothing to report.");
  });

  it("says so when an agent timed out or was cut off before answering", async () => {
    mocks.conversationFindMany.mockResolvedValue([
      agent("a_lena", "Lena", "2026-11-16T20:00:00Z"),
      agent("a_max", "Max", "2026-11-16T20:00:00Z"),
    ]);
    mocks.askForStandup.mockImplementation(
      ({ agent: asked }: { agent: { id: string } }) =>
        Promise.resolve(
          asked.id === "a_lena"
            ? { kind: "timeout" }
            : { kind: "answered", text: "  ", inputTokens: 40_000, outputTokens: 0 },
        ),
    );
    const result = await runStandup({ instanceId: "inst_1", deadlineAt: Date.now() + 200_000, now });
    const text = posted().content[0]?.text;
    expect(text).toContain("### Lena\nDidn't report: it took too long.");
    expect(text).toContain("### Max\nDidn't report: it ran out of budget before answering.");
    expect(result.inputTokens).toBe(40_000);
  });

  it("marks agents it couldn't start before the deadline", async () => {
    mocks.conversationFindMany.mockResolvedValue([
      agent("a_lena", "Lena", "2026-11-16T20:00:00Z"),
    ]);
    await runStandup({ instanceId: "inst_1", deadlineAt: Date.now() - 1, now });
    expect(mocks.askForStandup).not.toHaveBeenCalled();
    expect(posted().content[0]?.text).toContain("### Lena\nDidn't report: ran out of time.");
  });
});
