import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/redis", () => ({ getRedis: () => null }));

import { acceptsImages, lightThinking } from "./model-traits";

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
