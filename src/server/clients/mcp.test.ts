import { describe, expect, it, vi } from "vitest";
import { generateText, stepCountIs } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

vi.mock("~/server/clients/db", () => ({ db: {} }));

import {
  MCP_CALL_TIMEOUT_MS,
  mcpModelOutput,
  mcpTool,
  toMcpToolOutput,
} from "./mcp";

const SCREENSHOT = {
  type: "image" as const,
  data: "aGVsbG8=",
  mimeType: "image/jpeg",
};
const MAPPING = { type: "text" as const, text: "Screenshot is 473x1024." };
const DEFINITION = {
  name: "phone_take_screenshot",
  inputSchema: { type: "object" as const, properties: {} },
};

function fakeClient(result: Awaited<ReturnType<Client["callTool"]>>) {
  const callTool = vi.fn<Client["callTool"]>().mockResolvedValue(result);
  return { client: { callTool }, callTool };
}

function execOptions(abortSignal?: AbortSignal) {
  return { toolCallId: "call_1", messages: [], abortSignal };
}

describe("toMcpToolOutput", () => {
  it("keeps text, separates images and names what it can't show", () => {
    const output = toMcpToolOutput([
      MAPPING,
      SCREENSHOT,
      {
        type: "resource",
        resource: { uri: "file:///notes.md", text: "# Notes" },
      },
      {
        type: "resource",
        resource: {
          uri: "file:///a.bin",
          mimeType: "application/zip",
          blob: "AA==",
        },
      },
      { type: "resource_link", name: "report", uri: "https://example.com/r" },
      { type: "audio", data: "AA==", mimeType: "audio/wav" },
    ]);
    expect(output.images).toEqual([
      { mediaType: "image/jpeg", data: "aGVsbG8=" },
    ]);
    expect(output.text).toBe(
      [
        "Screenshot is 473x1024.",
        "file:///notes.md\n# Notes",
        "[file:///a.bin: application/zip content not shown]",
        "[report: https://example.com/r]",
        "[audio/wav audio not shown]",
      ].join("\n"),
    );
  });
});

describe("mcpModelOutput", () => {
  const withImage = {
    text: "Screenshot is 473x1024.",
    images: [{ mediaType: "image/jpeg", data: "aGVsbG8=" }],
  };

  it("is plain text when there is no image", () => {
    expect(
      mcpModelOutput({ text: "Tapped (10, 20).", images: [] }, true),
    ).toEqual({
      type: "text",
      value: "Tapped (10, 20).",
    });
  });

  it("sends images as image parts to a model that can view them", () => {
    expect(mcpModelOutput(withImage, true)).toEqual({
      type: "content",
      value: [
        { type: "text", text: "Screenshot is 473x1024." },
        { type: "image-data", data: "aGVsbG8=", mediaType: "image/jpeg" },
      ],
    });
  });

  it("replaces images with a note for a model that can't", () => {
    const out = mcpModelOutput(withImage, false);
    expect(out.type).toBe("text");
    expect(out.type === "text" && out.value).toMatch(
      /^Screenshot is 473x1024\.\n\[image\/jpeg image not shown: /,
    );
    expect(JSON.stringify(out)).not.toContain("aGVsbG8=");
  });

  it("passes a guard's refusal through as text", () => {
    const refusal = { successful: false, held: true, error: "Held" };
    expect(mcpModelOutput(refusal, true)).toEqual({
      type: "text",
      value: JSON.stringify(refusal),
    });
  });
});

describe("mcpTool", () => {
  it("calls the server with the long timeout and the run's abort signal", async () => {
    const { client, callTool } = fakeClient({ content: [MAPPING, SCREENSHOT] });
    const t = mcpTool(client, "ph", DEFINITION, true);
    const controller = new AbortController();

    const output = await t.execute?.({}, execOptions(controller.signal));

    expect(output).toEqual({
      text: "Screenshot is 473x1024.",
      images: [{ mediaType: "image/jpeg", data: "aGVsbG8=" }],
    });
    expect(callTool).toHaveBeenCalledWith(
      { name: "phone_take_screenshot", arguments: {} },
      undefined,
      {
        timeout: MCP_CALL_TIMEOUT_MS,
        resetTimeoutOnProgress: true,
        signal: controller.signal,
      },
    );
  });

  it("throws on an isError result so the call is recorded as failed", async () => {
    const { client } = fakeClient({
      content: [{ type: "text", text: "device s_1 is not running" }],
      isError: true,
    });
    const t = mcpTool(client, "ph", DEFINITION, true);

    await expect(t.execute?.({}, execOptions())).rejects.toThrow(
      "device s_1 is not running",
    );
  });

  it("reaches the model as an image part through the tool loop", async () => {
    const { client } = fakeClient({ content: [MAPPING, SCREENSHOT] });
    const prompts: string[] = [];
    let calls = 0;
    const usage = {
      inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 5, text: 5, reasoning: 0 },
    };
    const model = new MockLanguageModelV3({
      doGenerate: async ({ prompt }) => {
        prompts.push(JSON.stringify(prompt));
        calls += 1;
        return calls === 1
          ? {
              content: [
                {
                  type: "tool-call" as const,
                  toolCallId: "call_1",
                  toolName: "ph_phone_take_screenshot",
                  input: "{}",
                },
              ],
              finishReason: { unified: "tool-calls" as const, raw: "tool_use" },
              usage,
              warnings: [],
            }
          : {
              content: [{ type: "text" as const, text: "A settings screen." }],
              finishReason: { unified: "stop" as const, raw: "end_turn" },
              usage,
              warnings: [],
            };
      },
    });

    await generateText({
      model,
      prompt: "What is on the screen?",
      tools: {
        ph_phone_take_screenshot: mcpTool(client, "ph", DEFINITION, true),
      },
      stopWhen: stepCountIs(2),
    });

    expect(prompts[1]).toContain('"type":"image-data"');
    expect(prompts[1]).toContain('"mediaType":"image/jpeg"');
  });
});
