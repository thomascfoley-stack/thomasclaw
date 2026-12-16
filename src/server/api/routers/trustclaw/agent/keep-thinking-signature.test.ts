import { describe, expect, it } from "vitest";
import { smoothStream, stepCountIs, streamText, tool } from "ai";
import { convertArrayToReadableStream, MockLanguageModelV3 } from "ai/test";
import { z } from "zod";
import { keepThinkingSignature } from "./keep-thinking-signature";

type StreamPart =
  Awaited<
    ReturnType<MockLanguageModelV3["doStream"]>
  >["stream"] extends ReadableStream<infer Part>
    ? Part
    : never;

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

describe("keepThinkingSignature", () => {
  it("hands Claude's signed thinking back with the tool result", async () => {
    const signed = { anthropic: { signature: "SIG" } };
    const replies = [
      convertArrayToReadableStream<StreamPart>([
        { type: "reasoning-start", id: "0" },
        {
          type: "reasoning-delta",
          id: "0",
          delta: "",
          providerMetadata: signed,
        },
        { type: "reasoning-end", id: "0" },
        {
          type: "tool-call",
          toolCallId: "toolu_1",
          toolName: "ping",
          input: "{}",
        },
        {
          type: "finish",
          finishReason: { unified: "tool-calls", raw: "tool_use" },
          usage,
        },
      ]),
      convertArrayToReadableStream<StreamPart>([
        { type: "text-start", id: "0" },
        { type: "text-delta", id: "0", delta: "All done." },
        { type: "text-end", id: "0" },
        {
          type: "finish",
          finishReason: { unified: "stop", raw: "end_turn" },
          usage,
        },
      ]),
    ];
    const model = new MockLanguageModelV3({
      doStream: () => Promise.resolve({ stream: replies.shift()! }),
    });

    const result = streamText({
      model,
      prompt: "hi",
      stopWhen: stepCountIs(2),
      tools: {
        ping: tool({ inputSchema: z.object({}), execute: () => "pong" }),
      },
      experimental_transform: [keepThinkingSignature(), smoothStream()],
    });

    await expect(result.text).resolves.toBe("All done.");
    expect(model.doStreamCalls[1]?.prompt[1]?.content).toMatchObject([
      { type: "reasoning", text: "", providerOptions: signed },
      { type: "tool-call", toolCallId: "toolu_1" },
    ]);
  });
});
