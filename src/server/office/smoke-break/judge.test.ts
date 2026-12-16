import { afterEach, beforeEach, expect, it, vi } from "vitest";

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
import { judge } from "./judge";

const START = Date.UTC(2026, 11, 15, 12);

const run = (params: { voices: string[]; deadlineAt: number }) =>
  judge({
    instanceId: "inst_1",
    ownerName: "Thomas",
    transcript: [],
    participants: [],
    onUsage: () => undefined,
    ...params,
  });

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  mocks.generateText.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("leaves the judge room to think, and asks Kimi to think little", async () => {
  const verdict = {
    ideas: [
      {
        title: "Follow up faster",
        summary: "Answer demo requests the same day.",
        proposedBy: "Ada",
        howItCameAbout: "Bo noticed the gap.",
        nextStep: "Draft a template.",
      },
    ],
    mood: "Lively",
  };
  mocks.generateText.mockResolvedValue({
    text: JSON.stringify(verdict),
    usage: {},
  });
  await expect(
    run({ voices: ["moonshot/kimi-k3"], deadlineAt: START + 60_000 }),
  ).resolves.toMatchObject(verdict);
  expect(mocks.generateText.mock.calls[0]?.[0]).toMatchObject({
    maxOutputTokens: 16_000,
    providerOptions: { openai: { reasoningEffort: "low" } },
  });
});

it("says plainly when an answer couldn't be read, and logs why", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (const text of ["Hello from your stand-in", '{"ideas":"none"}']) {
    mocks.generateText.mockResolvedValue({ text, usage: {} });
    await expect(
      run({ voices: ["claude-sonnet-5-5"], deadlineAt: START + 60_000 }),
    ).rejects.toThrow(/^The AI's answer couldn't be read\. Try again\.$/);
  }
  expect(log.mock.calls[0]?.[0]).toContain("is not valid JSON");
  expect(log.mock.calls[0]?.[0]).toContain("claude-sonnet-5-5");
});

it("says plainly that a key was refused, and logs the provider's words", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.generateText.mockRejectedValue(
    new APICallError({
      message: "Incorrect API key provided: sk-proj-ab*****xyz.",
      url: "https://api.openai.com/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 401,
    }),
  );
  await expect(
    run({ voices: ["openai/gpt-5.5"], deadlineAt: START + 60_000 }),
  ).rejects.toThrow(
    /^OpenAI refused your API key\. Replace it in Settings, then try again\.$/,
  );
  expect(log.mock.calls[0]?.[0]).toContain("openai/gpt-5.5");
  expect(log.mock.calls[0]?.[0]).toContain("sk-proj-ab*****xyz");
});

// The function is killed 70 s after the deadline (run-single-job.ts), which
// would leave the job locked and the night "running".
it("gives up on slow judges while the night can still be settled", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const timeout = vi.spyOn(AbortSignal, "timeout");
  mocks.generateText.mockImplementation(() => {
    vi.advanceTimersByTime(Number(timeout.mock.lastCall?.[0]));
    return Promise.reject(
      new DOMException(
        "The operation was aborted due to timeout",
        "TimeoutError",
      ),
    );
  });
  const deadlineAt = START + 60_000;
  await expect(
    run({ voices: ["claude-sonnet-5-5", "openai/gpt-5.5"], deadlineAt }),
  ).rejects.toThrow("The AI took too long to answer. Try again.");
  expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([80_000, 20_000]);
  expect(Date.now()).toBeLessThan(deadlineAt + 70_000);
});
