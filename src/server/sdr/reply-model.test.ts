import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/env", () => ({ env: { MOONSHOT_API_KEY: "test-key" } }));
vi.mock("~/server/clients/db", () => ({ db: {} }));

import { getReplyModel } from "./reply-model";

afterEach(() => vi.unstubAllGlobals());

describe("getReplyModel", () => {
  it("leaves Kimi room to think and asks it to think little", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        choices: [
          { index: 0, message: { role: "assistant", content: "{}" }, finish_reason: "stop" },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await getReplyModel()?.call({ system: "s", prompt: "p" });
    expect(
      JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string),
    ).toMatchObject({
      model: "kimi-k3",
      max_tokens: 4_000,
      reasoning_effort: "low",
    });
  });
});
