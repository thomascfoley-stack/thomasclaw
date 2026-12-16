import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  conversationFindMany: vi.fn(),
  scorecardFindMany: vi.fn(),
  scorecardUpsert: vi.fn(),
  scorecardUpdate: vi.fn(),
  proposalFindMany: vi.fn(),
  proposalCreateMany: vi.fn(),
  flagFindFirst: vi.fn(),
  flagCreate: vi.fn(),
  loadScorecardInput: vi.fn(),
  generateText: vi.fn(),
  resolveAgentModel: vi.fn(),
}));

vi.mock("ai", () => ({ generateText: mocks.generateText }));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.instanceFindUnique },
    conversation: { findMany: mocks.conversationFindMany },
    agentScorecard: {
      findMany: mocks.scorecardFindMany,
      upsert: mocks.scorecardUpsert,
      update: mocks.scorecardUpdate,
    },
    agentInstructionProposal: {
      findMany: mocks.proposalFindMany,
      createMany: mocks.proposalCreateMany,
    },
    agentFlag: { findFirst: mocks.flagFindFirst, create: mocks.flagCreate },
  },
}));
vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => false,
  hydraCollectionFor: (id: string) => id,
  hydraIngestTextDocument: vi.fn(),
}));
vi.mock("~/server/api/routers/trustclaw/agent/resolve-model", () => ({
  resolveAgentModel: mocks.resolveAgentModel,
}));
vi.mock("./load", () => ({ loadScorecardInput: mocks.loadScorecardInput }));

import { PROPOSALS_FLAG_TITLE, proposalFingerprint } from "./proposals";
import { REVIEW_TOKEN_CAP, runWeeklyReview } from "./run";
import type { ScorecardInput } from "./scorecard";

const now = new Date("2026-11-13T23:00:00.000Z");
const instructions = "Check my inbox every morning.";
const agent = (id: string, title: string) => ({
  id,
  title,
  agentRole: "EA",
  agentInstructions: instructions,
  lastMessageAt: now,
});

const idle: ScorecardInput = {
  timezone: "America/Los_Angeles",
  runs: [],
  flagsRaised: [],
  flagsCleared: [],
  openFlags: 0,
  thread: [],
};
const busy: ScorecardInput = {
  ...idle,
  runs: [
    { heartbeat: false, status: "succeeded", resultText: "Sent" },
    { heartbeat: false, status: "failed", resultText: null },
  ],
  thread: [
    { role: "user", at: new Date("2026-11-10T17:00:00Z"), text: "Draft it", source: "web" },
    { role: "assistant", at: new Date("2026-11-10T17:01:00Z"), regenerated: false },
    { role: "user", at: new Date("2026-11-10T17:02:00Z"), text: "You forgot the attachment", source: "web" },
  ],
};
const loaded = (input: ScorecardInput) => ({
  input,
  failures: ["Gmail token expired"],
  flagTitles: [],
});

const review = {
  performance: "One of two runs failed.",
  collaboration: "Thomas corrected me once.",
  toUser: "Reconnect Gmail.",
  toAgent: "I'll attach files every time.",
};
const answer = (proposals: Array<Record<string, string>>) => ({
  text: JSON.stringify({ review, proposals }),
  usage: { inputTokens: 4000, outputTokens: 600 },
});
const add = (after: string) => ({
  kind: "add",
  after,
  reason: "I forgot an attachment.",
  evidence: '"You forgot the attachment"',
});

type ScorecardUpdate = { data: { review?: object; reviewError?: string | null } };
type CreateMany = { data: Array<{ after: string | null; fingerprint: string }> };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.instanceFindUnique.mockResolvedValue({
    anthropicModel: "moonshot/kimi-k3",
    user: { name: "Thomas", timezone: "America/Los_Angeles" },
  });
  mocks.resolveAgentModel.mockResolvedValue({});
  mocks.scorecardFindMany.mockResolvedValue([]);
  mocks.scorecardUpsert.mockResolvedValue({ id: "card_1" });
  mocks.scorecardUpdate.mockResolvedValue({});
  mocks.proposalFindMany.mockResolvedValue([]);
  mocks.proposalCreateMany.mockImplementation((args: CreateMany) =>
    Promise.resolve({ count: args.data.length }),
  );
  mocks.flagFindFirst.mockResolvedValue(null);
  mocks.flagCreate.mockResolvedValue({ id: "flag_1" });
});

const run = () =>
  runWeeklyReview({ instanceId: "inst_1", deadlineAt: Date.now() + 200_000, now });

describe("runWeeklyReview", () => {
  it("skips an agent with no activity: no row, no model call", async () => {
    mocks.conversationFindMany.mockResolvedValue([agent("a_idle", "Idle")]);
    mocks.loadScorecardInput.mockResolvedValue(loaded(idle));
    const result = await run();
    expect(mocks.scorecardUpsert).not.toHaveBeenCalled();
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(result.summary).toBe(
      "Weekly review 2026-W46: 0 reviews written, 0 suggestions, 1 quiet agent skipped.",
    );
  });

  it("stores one row per agent per week, the review and at most three new proposals, and raises one flag", async () => {
    mocks.conversationFindMany.mockResolvedValue([agent("a_lena", "Lena")]);
    mocks.loadScorecardInput.mockResolvedValue(loaded(busy));
    mocks.generateText.mockResolvedValue(
      answer([add("One."), add("Two."), add("Three."), add("Four.")]),
    );
    const result = await run();

    expect(mocks.scorecardUpsert.mock.calls[0]?.[0]).toMatchObject({
      where: { conversationId_weekKey: { conversationId: "a_lena", weekKey: "2026-W46" } },
      create: { instanceId: "inst_1", weekKey: "2026-W46", score: 25 },
    });
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
    const call = mocks.generateText.mock.calls[0]?.[0] as {
      maxOutputTokens: number;
      messages: Array<{ content: string }>;
    };
    expect(call).toMatchObject({
      maxOutputTokens: 16_000,
      providerOptions: { openai: { reasoningEffort: "low" } },
    });
    expect(call.messages[0]?.content).toContain("- You forgot the attachment");
    expect((mocks.scorecardUpdate.mock.calls[0] as [ScorecardUpdate])[0].data).toMatchObject({
      review,
      reviewError: null,
      inputTokens: 4000,
      outputTokens: 600,
    });
    const created = (mocks.proposalCreateMany.mock.calls[0] as [CreateMany])[0].data;
    expect(created.map((p) => p.after)).toEqual(["One.", "Two.", "Three."]);
    expect(mocks.flagCreate).toHaveBeenCalledTimes(1);
    expect(mocks.flagCreate.mock.calls[0]?.[0]).toMatchObject({
      data: { conversationId: "a_lena", title: PROPOSALS_FLAG_TITLE },
    });
    expect(result).toEqual({
      summary: "Weekly review 2026-W46: 1 review written, 3 suggestions.",
      inputTokens: 4000,
      outputTokens: 600,
    });
  });

  it("never proposes an edit the user already rejected, and raises no flag without new ones", async () => {
    mocks.conversationFindMany.mockResolvedValue([agent("a_lena", "Lena")]);
    mocks.loadScorecardInput.mockResolvedValue(loaded(busy));
    mocks.proposalFindMany.mockResolvedValue([
      {
        kind: "add",
        before: null,
        after: "Always attach files.",
        status: "rejected",
        fingerprint: proposalFingerprint({ kind: "add", before: null, after: "Always attach files." }),
      },
    ]);
    mocks.generateText.mockResolvedValue(answer([add("always attach files")]));
    const result = await run();
    const prompt = (
      mocks.generateText.mock.calls[0]?.[0] as { messages: Array<{ content: string }> }
    ).messages[0]?.content;
    expect(prompt).toContain('- add "Always attach files."');
    expect(mocks.proposalCreateMany).not.toHaveBeenCalled();
    expect(mocks.flagCreate).not.toHaveBeenCalled();
    expect(result.summary).toContain("1 review written, 0 suggestions");
  });

  it("retries bad JSON once, then records why the review is missing", async () => {
    mocks.conversationFindMany.mockResolvedValue([agent("a_lena", "Lena")]);
    mocks.loadScorecardInput.mockResolvedValue(loaded(busy));
    mocks.generateText.mockResolvedValue({
      text: "Great week!",
      usage: { inputTokens: 4000, outputTokens: 50 },
    });
    const result = await run();
    expect(mocks.generateText).toHaveBeenCalledTimes(2);
    expect((mocks.scorecardUpdate.mock.calls[0] as [ScorecardUpdate])[0].data).toMatchObject({
      reviewError: "The model's answer was not valid JSON.",
    });
    expect(mocks.scorecardUpsert).toHaveBeenCalledTimes(1);
    expect(result.summary).toContain("1 failed");
    expect(result.inputTokens).toBe(8000);
  });

  it("still retries after a first try that thought up to its limit", async () => {
    mocks.conversationFindMany.mockResolvedValue([agent("a_lena", "Lena")]);
    mocks.loadScorecardInput.mockResolvedValue(loaded(busy));
    mocks.generateText
      .mockResolvedValueOnce({
        text: "",
        usage: { inputTokens: 10_000, outputTokens: 16_000 },
      })
      .mockResolvedValueOnce(answer([]));
    const result = await run();
    expect(result.summary).toContain("1 review written");
  });

  it("stops retrying once the agent's token cap is spent", async () => {
    mocks.conversationFindMany.mockResolvedValue([agent("a_lena", "Lena")]);
    mocks.loadScorecardInput.mockResolvedValue(loaded(busy));
    mocks.generateText.mockResolvedValue({
      text: "not json",
      usage: { inputTokens: REVIEW_TOKEN_CAP, outputTokens: 10 },
    });
    await run();
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
  });

  it("still stores the numbers when the model can't be resolved", async () => {
    mocks.conversationFindMany.mockResolvedValue([agent("a_lena", "Lena")]);
    mocks.loadScorecardInput.mockResolvedValue(loaded(busy));
    mocks.resolveAgentModel.mockRejectedValue(new Error("Add your Anthropic key"));
    const result = await run();
    expect(mocks.scorecardUpsert).toHaveBeenCalledTimes(1);
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect((mocks.scorecardUpdate.mock.calls[0] as [ScorecardUpdate])[0].data).toMatchObject({
      reviewError: "Add your Anthropic key",
    });
    expect(result.summary).toContain("1 failed");
  });

  it("keeps a review already written this week and only refreshes the numbers", async () => {
    mocks.conversationFindMany.mockResolvedValue([agent("a_lena", "Lena")]);
    mocks.loadScorecardInput.mockResolvedValue(loaded(busy));
    mocks.scorecardFindMany.mockResolvedValue([{ conversationId: "a_lena" }]);
    const result = await run();
    expect(mocks.scorecardUpsert).toHaveBeenCalledTimes(1);
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(result.summary).toBe("Weekly review 2026-W46: 0 reviews written, 0 suggestions.");
  });
});
