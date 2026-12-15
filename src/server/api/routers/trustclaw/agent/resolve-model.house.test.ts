import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockEnv = vi.hoisted(() => ({
  env: {
    DEEPSEEK_API_KEY: "ds_test_key" as string | undefined,
    MOONSHOT_API_KEY: "ms_test_key" as string | undefined,
    OPENROUTER_API_KEY: undefined as string | undefined,
  },
}));
vi.mock("~/env", () => mockEnv);
vi.mock("~/server/clients/redis", () => ({ getRedis: () => null }));
vi.mock("~/server/clients/db", () => ({ db: {} }));

import {
  currentHouseProviderModelId,
  resolveCurrentHouseModel,
  resolveHouseModel,
} from "./resolve-model";

const fetchMock = vi.fn<typeof fetch>();

// What each provider's GET /models returns (OpenAI-compatible list).
const CATALOGS: Record<string, string[]> = {
  "https://api.deepseek.com/v1/models": [
    "deepseek-v4-flash",
    "deepseek-v4-pro",
    "deepseek-v4.1-flash",
    "deepseek-v4.1-flash-1017",
    "deepseek-v4-pro-0813",
  ],
  "https://api.moonshot.ai/v1/models": [
    "kimi-k2.5",
    "kimi-k2.6",
    "kimi-k2.7-code",
    "kimi-k2.7-code-highspeed",
    "kimi-k3",
    "kimi-k3-preview",
  ],
  "https://openrouter.ai/api/v1/models": [
    "moonshotai/kimi-k3",
    "moonshotai/kimi-k3.1-pro",
    "moonshotai/kimi-k4-preview",
  ],
};

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input) => {
    const url =
      input instanceof URL
        ? input.href
        : typeof input === "string"
          ? input
          : input.url;
    const ids = CATALOGS[url];
    if (!ids) return new Response("not found", { status: 404 });
    return Response.json({ object: "list", data: ids.map((id) => ({ id })) });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  mockEnv.env.MOONSHOT_API_KEY = "ms_test_key";
  mockEnv.env.OPENROUTER_API_KEY = undefined;
});

describe("house model slots", () => {
  it("serves the newest release in a followed line", async () => {
    expect(
      (await resolveCurrentHouseModel("house/deepseek"))?.providerModelId,
    ).toBe("deepseek-v4.1-flash");
    expect(await currentHouseProviderModelId("house/deepseek")).toBe(
      "deepseek-v4.1-flash",
    );
  });

  it("stays put when the line has no newer stable release", async () => {
    expect(
      (await resolveCurrentHouseModel("house/deepseek-pro"))?.providerModelId,
    ).toBe("deepseek-v4-pro");
    expect(
      (await resolveCurrentHouseModel("house/kimi-k3"))?.providerModelId,
    ).toBe("kimi-k3");
  });

  it("keeps version-pinned slots and Radar's pinned route unchanged", async () => {
    expect(
      (await resolveCurrentHouseModel("house/kimi-k2.6"))?.providerModelId,
    ).toBe("kimi-k2.6");
    expect(resolveHouseModel("house/deepseek")?.providerModelId).toBe(
      "deepseek-v4-flash",
    );
  });

  it("serves the newest model left once a provider retires the slot's own", async () => {
    // Through OpenRouter: the lists above are already cached per provider.
    mockEnv.env.MOONSHOT_API_KEY = undefined;
    mockEnv.env.OPENROUTER_API_KEY = "or_test_key";
    expect(await currentHouseProviderModelId("house/kimi-k2.6")).toBe(
      "moonshotai/kimi-k3.1-pro",
    );
    expect(await currentHouseProviderModelId("house/kimi-k3")).toBe(
      "moonshotai/kimi-k3",
    );
  });
});
