import { describe, expect, it } from "vitest";
import { simulateReadableStream, stepCountIs, tool, ToolLoopAgent } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";

// Pins the AI SDK behaviour the segmented run relies on (drive-run.ts): a
// stop condition that cuts the tool loop mid-task surfaces as a "tool-calls"
// finish, and onFinish has completed (the row is persisted) by the time
// fullStream closes - so the handoff never races the checkpoint.
function toolCallStep(n: number) {
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: "stream-start" as const, warnings: [] },
        {
          type: "tool-call" as const,
          toolCallId: `call_${n}`,
          toolName: "fill_row",
          input: JSON.stringify({ row: n }),
        },
        {
          type: "finish" as const,
          finishReason: { unified: "tool-calls" as const, raw: "tool_use" },
          usage: {
            inputTokens: {
              total: 10,
              noCache: 10,
              cacheRead: 0,
              cacheWrite: 0,
            },
            outputTokens: { total: 5, text: 5, reasoning: 0 },
          },
        },
      ],
    }),
  };
}

describe("segment cut on a real tool loop", () => {
  it("finishes with tool-calls after onFinish has persisted", async () => {
    let calls = 0;
    const model = new MockLanguageModelV3({
      doStream: async () => toolCallStep(++calls),
    });
    let persisted = false;
    const agent = new ToolLoopAgent({
      model,
      tools: {
        fill_row: tool({
          inputSchema: z.object({ row: z.number() }),
          execute: async ({ row }) => ({ filled: row }),
        }),
      },
      // Stand-in for the time budget: the model wants to keep going forever.
      stopWhen: [stepCountIs(100), ({ steps }) => steps.length >= 3],
      onFinish: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        persisted = true;
      },
    });

    const result = await agent.stream({ prompt: "fill all rows" });
    let finishReason: string | null = null;
    let finishedSteps = 0;
    for await (const part of result.fullStream) {
      if (part.type === "finish-step") finishedSteps++;
      if (part.type === "finish") finishReason = part.finishReason;
    }

    expect(finishedSteps).toBe(3);
    expect(finishReason).toBe("tool-calls");
    expect(persisted).toBe(true);
  });
});
