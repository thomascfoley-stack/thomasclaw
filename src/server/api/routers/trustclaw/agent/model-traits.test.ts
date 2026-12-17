import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/redis", () => ({ getRedis: () => null }));

import { acceptsImages, lightThinking, quickLook } from "./model-traits";

const fetchMock = vi.fn<(url: string) => Promise<Response>>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

describe("acceptsImages", () => {
  it("knows which DeepSeek model can look", async () => {
    await expect(acceptsImages("deepseek/deepseek-v4-pro")).resolves.toBe(
      false,
    );
    await expect(acceptsImages("deepseek/deepseek-flash")).resolves.toBe(true);
  });

  it("goes by OpenRouter's listing", async () => {
    const listing = (...input_modalities: string[]) =>
      Response.json({ data: { architecture: { input_modalities } } });
    fetchMock.mockResolvedValueOnce(listing("text"));
    await expect(acceptsImages("openrouter/acme/words")).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/models/acme/words/endpoints",
      expect.anything(),
    );
    fetchMock.mockResolvedValueOnce(listing("text", "image"));
    await expect(acceptsImages("openrouter/acme/eyes")).resolves.toBe(true);
  });

  it("lets the provider decide when it can't tell", async () => {
    const quiet = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    fetchMock.mockRejectedValue(new Error("offline"));
    await expect(acceptsImages("openrouter/acme/unknown")).resolves.toBe(true);
    quiet.mockRestore();
    fetchMock.mockClear();
    for (const id of ["claude-sonnet-5-5", "openai/gpt-5.5", "groq/llama"]) {
      await expect(acceptsImages(id)).resolves.toBe(true);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("lightThinking", () => {
  it("is asked only of the Kimi models that take it", () => {
    expect(lightThinking("moonshot/kimi-k3")).toEqual({
      providerOptions: { openai: { reasoningEffort: "low" } },
    });
    for (const judge of ["kimi-k3", "moonshotai/kimi-k3"]) {
      expect(lightThinking(judge)).toEqual(lightThinking("moonshot/kimi-k3"));
    }
    expect(lightThinking("deepseek-v4-flash")).toEqual({});
    expect(lightThinking("moonshot/kimi-k2.6")).toEqual({});
    expect(lightThinking("claude-sonnet-5-5")).toEqual({});
  });
});

describe("quickLook", () => {
  const claude = { providerOptions: { anthropic: { effort: "low" } } };
  const openai = { providerOptions: { openai: { reasoningEffort: "low" } } };
  const gemini = (thinkingConfig: object) => ({
    providerOptions: { google: { thinkingConfig } },
  });

  it.each([
    ["claude-opus-5-5", claude],
    ["claude-sonnet-5-5", claude],
    ["anthropic/claude-haiku-5-5", claude],
    ["claude-opus-4-6", claude],
    ["google/gemini-3.8-flash", gemini({ thinkingLevel: "low" })],
    ["google/gemini-2.5-flash", gemini({ thinkingBudget: 0 })],
    ["openai/gpt-5.5", openai],
    ["openrouter/openai/gpt-5.5", openai],
    ["moonshot/kimi-k3", openai],
    ["openrouter/moonshotai/kimi-k3", openai],
  ])("keeps %s from thinking long", (modelId, settings) => {
    expect(quickLook(modelId)).toEqual(settings);
  });

  it("covers whatever serves a company slot", () => {
    expect(quickLook("company/gpt")).toEqual(quickLook("company/gemini-flash"));
    expect(quickLook("company/gpt")).toMatchObject(openai);
    expect(quickLook("company/gpt")).toMatchObject(
      gemini({ thinkingLevel: "low" }),
    );
  });

  // Each of these turns the setting down, and the whole request with it.
  it.each([
    "claude-haiku-4-5",
    "claude-sonnet-4-5",
    "claude-3-5-sonnet-20241022",
    "google/gemini-2.5-pro",
    "openai/gpt-4o",
    "openai/gpt-5-pro",
    "openai/gpt-5-chat-latest",
    "openrouter/meta-llama/llama-4-maverick",
    "xai/grok-4",
  ])("asks nothing of %s", (modelId) => {
    expect(quickLook(modelId)).toEqual({});
  });
});
