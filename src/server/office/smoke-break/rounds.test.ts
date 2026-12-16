import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ generateText: vi.fn() }));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  generateText: mocks.generateText,
}));
vi.mock("~/server/api/routers/trustclaw/agent/resolve-model", () => ({
  resolveAgentModel: (_instanceId: string, voice: string) =>
    Promise.resolve(voice),
}));

import { APICallError } from "ai";
import { runRounds } from "./rounds";

beforeEach(() => {
  mocks.generateText.mockReset().mockResolvedValue({
    text: "Ship it.",
    usage: { inputTokens: 1, outputTokens: 1 },
  });
});

const bot = (id: string, voice: string) => ({
  id,
  name: id,
  team: "Agents",
  role: null,
  voice,
  self: false,
});
const run = () =>
  runRounds({
    instanceId: "inst_1",
    participants: [bot("ada", "moonshot/kimi-k3"), bot("bo", "claude-sonnet-5-5")],
    ownerName: "Thomas",
    office: "",
    memory: [],
    briefing: "",
    earlierIdeas: [],
    deadlineAt: Date.now() + 60_000,
    reserveMs: 0,
  });

it("says plainly that a voice was too slow", async () => {
  mocks.generateText.mockRejectedValueOnce(
    new DOMException("The operation was aborted due to timeout", "TimeoutError"),
  );
  const state = await run();
  expect([...state.quiet]).toEqual([["ada", "took longer than 40 seconds"]]);
});

it("says plainly that a key was refused, and logs the provider's words", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.generateText.mockRejectedValueOnce(
    new APICallError({
      message: "Incorrect API key provided: sk-proj-ab*****xyz.",
      url: "https://api.openai.com/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 401,
    }),
  );
  const state = await run();
  expect([...state.quiet]).toEqual([
    [
      "ada",
      "OpenAI refused your API key. Replace it in Settings, then try again",
    ],
  ]);
  expect(log.mock.calls[0]?.[0]).toContain("sk-proj-ab*****xyz");
  log.mockRestore();
});

it("leaves every voice room to think, and asks Kimi to think little", async () => {
  const state = await run();
  expect(state.transcript).toHaveLength(6);
  const calls = mocks.generateText.mock.calls.map(
    ([call]) => call as { model: string; maxOutputTokens: number; providerOptions?: object },
  );
  for (const call of calls) {
    expect(call.maxOutputTokens).toBe(16_000);
    expect(call.providerOptions).toEqual(
      call.model === "moonshot/kimi-k3"
        ? { openai: { reasoningEffort: "low" } }
        : undefined,
    );
  }
});
