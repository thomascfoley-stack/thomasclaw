import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(
  (): { MOONSHOT_API_KEY?: string; OPENROUTER_API_KEY?: string } => ({}),
);
vi.mock("~/env", () => ({ env }));
vi.mock("~/server/clients/db", () => ({ db: {} }));

import { RADAR_QUALITY } from "./config";
import { buildJudgePrompt, worstCaseCallUsd } from "./quality-judge";
import { getQualityJudgeModel } from "./quality-model";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(() =>
    Promise.resolve(
      Response.json({
        choices: [
          { index: 0, message: { role: "assistant", content: "{}" }, finish_reason: "stop" },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete env.MOONSHOT_API_KEY;
  delete env.OPENROUTER_API_KEY;
});

const sent = () =>
  JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string) as object;

describe("getQualityJudgeModel", () => {
  it.each([
    ["MOONSHOT_API_KEY", "kimi-k3"],
    ["OPENROUTER_API_KEY", "moonshotai/kimi-k3"],
  ] as const)("asks Kimi to think little (%s)", async (key, model) => {
    env[key] = "test-key";
    await getQualityJudgeModel()?.call({
      system: "s",
      prompt: "p",
      abortSignal: new AbortController().signal,
    });
    expect(sent()).toMatchObject({
      model,
      max_tokens: RADAR_QUALITY.maxOutputTokens,
      reasoning_effort: "low",
    });
  });

  it("keeps a full chunk of posts under the spend cap", () => {
    const prompt = buildJudgePrompt({
      key: "post:1",
      postText: "x".repeat(RADAR_QUALITY.postExcerptChars),
      author: {
        name: "Ada Lovelace",
        title: "Head of AI",
        headline: "Building agents",
        companyName: "Example",
        location: "London",
      },
      actions: [
        {
          competitorName: "Pinecone",
          repRole: "AE",
          action: "Commented",
          commentText: "y".repeat(RADAR_QUALITY.commentExcerptChars),
        },
      ],
      hints: [],
    });
    expect(RADAR_QUALITY.chunkSize * worstCaseCallUsd(prompt)).toBeLessThan(
      RADAR_QUALITY.maxCostUsdPerScan,
    );
  });
});
