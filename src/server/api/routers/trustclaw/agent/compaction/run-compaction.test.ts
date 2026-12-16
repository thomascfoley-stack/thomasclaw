import { beforeEach, describe, expect, it, vi } from "vitest";
import { MockLanguageModelV3 } from "ai/test";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  resolveAgentModel: vi.fn(),
  rememberInHydra: vi.fn(),
}));

vi.mock("~/server/clients/db", () => ({
  db: { conversation: { update: mocks.update } },
}));
vi.mock("~/server/clients/redis", () => ({ getRedis: () => null }));
vi.mock("../resolve-model", () => ({
  resolveAgentModel: mocks.resolveAgentModel,
}));
vi.mock("../tools/hydra-memory", () => ({
  rememberInHydra: mocks.rememberInHydra,
}));
vi.mock("./memory-flush", () => ({ runMemoryFlush: vi.fn() }));

import { runCompaction } from "./run-compaction";

function answering(text: string) {
  const model = new MockLanguageModelV3({
    doGenerate: {
      content: text ? [{ type: "text", text }] : [],
      finishReason: { unified: text ? "stop" : "length", raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    },
  });
  mocks.resolveAgentModel.mockResolvedValue(model);
  return model;
}

const compact = (remember = true) =>
  runCompaction({
    instanceId: "inst_1",
    conversationId: "conv_1",
    anthropicModel: "moonshot/kimi-k3",
    messagesToCompact: [
      { role: "user", content: "The launch code word is PELICAN-42" },
      { role: "assistant", content: "Noted." },
    ],
    cutAt: new Date("2030-01-01T00:00:00Z"),
    previousSummary: "Earlier: they plan a launch.",
    compactionCount: 1,
    remember,
  });

describe("runCompaction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.update.mockResolvedValue({});
  });

  it("saves the summary and moves the cut", async () => {
    const model = answering("The code word is PELICAN-42.");
    await expect(compact()).resolves.toMatchObject({
      summary: "The code word is PELICAN-42.",
    });
    expect(mocks.update.mock.calls[0]?.[0]).toMatchObject({
      data: { lastCompactionSummary: "The code word is PELICAN-42." },
    });
    expect(model.doGenerateCalls[0]?.providerOptions).toEqual({
      openai: { reasoningEffort: "low" },
    });
  });

  it("remembers the summary only when nobody turned memory off", async () => {
    answering("The code word is PELICAN-42.");
    await compact();
    expect(mocks.rememberInHydra).toHaveBeenCalledTimes(1);
    await expect(compact(false)).resolves.not.toBeNull();
    expect(mocks.rememberInHydra).toHaveBeenCalledTimes(1);
  });

  it("keeps the history when the model ran out of room before writing", async () => {
    const quiet = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const model = answering("");
    await expect(compact()).resolves.toBeNull();
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.rememberInHydra).not.toHaveBeenCalled();
    quiet.mockRestore();
  });
});
