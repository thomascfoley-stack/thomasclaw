import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/redis", () => ({ getRedis: () => null }));

import { findClaudeModel, getClaudeCatalog } from "./anthropic-models";

const fetchMock = vi.fn<typeof fetch>();

const urlOf = (input: RequestInfo | URL) =>
  input instanceof URL
    ? input.href
    : typeof input === "string"
      ? input
      : input.url;

function page(
  data: Array<Record<string, string | number | object>>,
  hasMore = false,
) {
  return new Response(
    JSON.stringify({
      data,
      has_more: hasMore,
      last_id: data.at(-1)?.id ?? null,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

const model = (id: string, name: string) => ({
  type: "model",
  id,
  display_name: name,
  created_at: "2026-10-01T00:00:00Z",
  max_input_tokens: 1_000_000,
  max_tokens: 128_000,
  capabilities: { structured_outputs: { supported: true } },
});

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getClaudeCatalog", () => {
  it("returns the static fallback without a key, and never calls Anthropic", async () => {
    const catalog = await getClaudeCatalog(null);
    expect(catalog.live).toBe(false);
    expect(catalog.models.map((m) => m.id)).toContain("claude-opus-5-5");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lists every page with the caller's key and keeps Anthropic's order", async () => {
    fetchMock
      .mockResolvedValueOnce(
        page([model("claude-opus-6", "Claude Opus 6")], true),
      )
      .mockResolvedValueOnce(
        page([
          model("claude-sonnet-5-5", "Claude Sonnet 5.5"),
          model("not-a-claude-id", "Something else"),
        ]),
      );

    const catalog = await getClaudeCatalog("sk-ant-key-pages");

    expect(catalog.live).toBe(true);
    expect(catalog.models.map((m) => m.id)).toEqual([
      "claude-opus-6",
      "claude-sonnet-5-5",
    ]);
    expect(catalog.models[0]).toMatchObject({
      label: "Claude Opus 6",
      contextWindow: 1_000_000,
      maxOutputTokens: 128_000,
      supportsStructuredOutput: true,
    });
    const [firstUrl, firstInit] = fetchMock.mock.calls[0]!;
    expect(urlOf(firstUrl)).toContain("/v1/models?limit=1000");
    expect(new Headers(firstInit?.headers).get("x-api-key")).toBe(
      "sk-ant-key-pages",
    );
    expect(urlOf(fetchMock.mock.calls[1]![0])).toContain(
      "after_id=claude-opus-6",
    );
  });

  it("caches per key", async () => {
    fetchMock.mockResolvedValue(
      page([model("claude-haiku-6", "Claude Haiku 6")]),
    );

    await getClaudeCatalog("sk-ant-key-cache");
    await getClaudeCatalog("sk-ant-key-cache");

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to the static list when Anthropic rejects the key", async () => {
    fetchMock.mockResolvedValue(new Response("nope", { status: 401 }));

    const catalog = await getClaudeCatalog("sk-ant-key-bad");

    expect(catalog.live).toBe(false);
    expect(catalog.models.length).toBeGreaterThan(0);
  });
});

describe("findClaudeModel", () => {
  it("finds models in the key's live catalog and rejects unknown ids", async () => {
    fetchMock.mockResolvedValue(
      page([model("claude-fable-6", "Claude Fable 6")]),
    );

    expect(
      await findClaudeModel("sk-ant-key-find", "claude-fable-6"),
    ).toMatchObject({ label: "Claude Fable 6" });
    expect(
      await findClaudeModel("sk-ant-key-find", "claude-made-up-1"),
    ).toBeNull();
  });
});
