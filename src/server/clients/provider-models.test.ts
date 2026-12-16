import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/catalog-cache", () => ({
  createCatalogCache: () => vi.fn(),
}));

import { fetchProviderModelIds } from "./provider-models";

afterEach(() => {
  vi.unstubAllGlobals();
});

const listed = (body: object) => {
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json(body)));
  return fetchProviderModelIds("https://provider.test/v1", "key");
};

describe("fetchProviderModelIds", () => {
  it("reads the list wrapped in data, and Together's bare one", async () => {
    expect(await listed({ data: [{ id: "models/gemini" }] })).toEqual([
      "gemini",
    ]);
    expect(await listed([{ id: "org/model", type: "chat" }])).toEqual([
      "org/model",
    ]);
  });

  it("doesn't take any other answer for an empty list", async () => {
    await expect(listed({ error: "nope" })).rejects.toThrow();
  });
});
