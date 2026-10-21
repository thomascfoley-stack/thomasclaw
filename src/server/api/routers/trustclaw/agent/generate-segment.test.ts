import { beforeEach, describe, expect, it, vi } from "vitest";
import { stepCountIs, tool, ToolLoopAgent, type ToolSet } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";

const mocks = vi.hoisted(() => ({
  messageUpdateMany: vi.fn(),
}));

vi.mock("~/server/clients/db", () => ({
  db: { message: { updateMany: mocks.messageUpdateMany } },
}));

import { generateSegment } from "./generate-segment";
import { SEGMENT_HARD_MS } from "./run-segments";

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

function toolCallTurn(n: number) {
  return {
    content: [
      {
        type: "tool-call" as const,
        toolCallId: `call_${n}`,
        toolName: "fill_row",
        input: JSON.stringify({ row: n }),
      },
    ],
    finishReason: { unified: "tool-calls" as const, raw: "tool_use" },
    usage,
    warnings: [],
  };
}

const textTurn = {
  content: [{ type: "text" as const, text: "All rows filled." }],
  finishReason: { unified: "stop" as const, raw: "end_turn" },
  usage,
  warnings: [],
};

// Resolves only when the call is aborted - a step still running at the
// segment's hard deadline.
function hangUntilAborted(signal: AbortSignal | undefined): Promise<never> {
  return new Promise((_, reject) => {
    signal?.addEventListener("abort", () =>
      reject(new DOMException("aborted", "AbortError")),
    );
  });
}

function agentWith(
  doGenerate: MockLanguageModelV3["doGenerate"],
  stopAfter = 100,
) {
  // Typed as the loose ToolSet, like prepareAgentRun's agent.
  const tools: ToolSet = {
    fill_row: tool({
      inputSchema: z.object({ row: z.number() }),
      execute: async ({ row }) => ({ filled: row }),
    }),
  };
  return new ToolLoopAgent({
    model: new MockLanguageModelV3({ doGenerate }),
    tools,
    stopWhen: [stepCountIs(100), ({ steps }) => steps.length >= stopAfter],
  });
}

function params(
  agent: ToolLoopAgent,
  overrides: Partial<Parameters<typeof generateSegment>[0]> = {},
): Parameters<typeof generateSegment>[0] {
  return {
    agent,
    messages: [{ role: "user", content: "fill all rows" }],
    assistantMessageId: "msg_1",
    canResume: true,
    segment: 1,
    invocationStartedAt: Date.now(),
    abortController: new AbortController(),
    logPrefix: "[test]",
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.messageUpdateMany.mockResolvedValue({ count: 1 });
});

describe("generateSegment", () => {
  it("is done when the model finishes on its own", async () => {
    let calls = 0;
    const agent = agentWith(async () =>
      ++calls === 1 ? toolCallTurn(1) : textTurn,
    );

    const outcome = await generateSegment(params(agent));

    expect(outcome.end).toEqual({ kind: "done" });
    expect(outcome.text).toBe("All rows filled.");
    expect(outcome.inputTokens).toBe(20);
    expect(outcome.errorMessage).toBeNull();
    expect(mocks.messageUpdateMany).not.toHaveBeenCalled();
  });

  it("continues when the soft budget cut the loop mid-task", async () => {
    let calls = 0;
    // The stop condition stands in for the soft time budget.
    const agent = agentWith(async () => toolCallTurn(++calls), 2);

    const outcome = await generateSegment(params(agent));

    expect(outcome.end).toEqual({ kind: "continue" });
    expect(outcome.stopped).toBe(false);
  });

  it("aborts a step still running at the hard deadline and keeps the finished steps", async () => {
    let calls = 0;
    const agent = agentWith(async (options) =>
      ++calls === 1 ? toolCallTurn(1) : hangUntilAborted(options.abortSignal),
    );

    const outcome = await generateSegment(
      params(agent, {
        invocationStartedAt: Date.now() - SEGMENT_HARD_MS + 50,
      }),
    );

    expect(outcome.end).toEqual({ kind: "continue" });
    expect(outcome.errorMessage).toBeNull();
    expect(outcome.inputTokens).toBe(10);
    expect(mocks.messageUpdateMany).toHaveBeenCalledWith({
      where: { id: "msg_1", content: { equals: [] } },
      data: {
        content: [
          expect.objectContaining({
            type: "dynamic-tool",
            toolCallId: "call_1",
            state: "output-available",
            output: { filled: 1 },
          }),
        ],
      },
    });
  });

  it("reports a stall when the hard deadline hit before any step finished", async () => {
    const agent = agentWith(async (options) =>
      hangUntilAborted(options.abortSignal),
    );

    const outcome = await generateSegment(
      params(agent, {
        invocationStartedAt: Date.now() - SEGMENT_HARD_MS + 20,
      }),
    );

    expect(outcome.end).toEqual({ kind: "stalled" });
    expect(mocks.messageUpdateMany).not.toHaveBeenCalled();
  });

  it("treats a caller's abort as a stop, not a budget cut", async () => {
    const abortController = new AbortController();
    const agent = agentWith(async (options) => {
      setTimeout(() => abortController.abort(), 10);
      return hangUntilAborted(options.abortSignal);
    });

    const outcome = await generateSegment(params(agent, { abortController }));

    expect(outcome.stopped).toBe(true);
    expect(outcome.end).toEqual({ kind: "done" });
    expect(outcome.errorMessage).toBeNull();
  });

  it("surfaces a provider failure as an error, not a handoff", async () => {
    const agent = agentWith(async () => {
      throw new Error("provider exploded");
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const outcome = await generateSegment(params(agent));

    expect(outcome.end).toEqual({ kind: "done" });
    expect(outcome.errorMessage).toEqual(expect.any(String));
  });
});
