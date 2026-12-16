import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  modelFindUnique: vi.fn(),
  upsert: vi.fn(),
  fetch: vi.fn<(url: string | URL, init?: RequestInit) => Promise<Response>>(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("~/server/company/access", () => ({
  companyName: () => "Company",
  isCompanyMember: () => false,
}));
vi.mock("~/server/clients/crypto", () => ({
  encryptSecret: (value: string) => `enc(${value})`,
  decryptSecret: (value: string) => value.slice(4, -1),
}));
vi.mock("./activity-memory", () => ({ recordActivity: vi.fn() }));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.instanceFindUnique },
    customModel: { findUnique: mocks.modelFindUnique, upsert: mocks.upsert },
  },
}));

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { addCustomModel } from "./addCustomModel";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const caller = createCallerFactory(router({ addCustomModel }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

const providerApiKey = "sk-the-users-own-key";
const lists = (...ids: string[]) =>
  mocks.fetch.mockImplementation(() =>
    Promise.resolve(
      Response.json({
        data: ids.map((id) => ({ id, display_name: id })),
        has_more: false,
      }),
    ),
  );
const savedIds = () =>
  mocks.upsert.mock.calls.map(
    ([call]: { create: { modelId: string } }[]) => call?.create.modelId,
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.instanceFindUnique.mockResolvedValue({ id: "inst_1" });
  mocks.modelFindUnique.mockResolvedValue(null);
  mocks.upsert.mockResolvedValue({ id: "model_1" });
});

describe("addCustomModel", () => {
  it("refuses a misspelled name and says which one was meant", async () => {
    lists("gpt-5.5", "gpt-5.5-mini");
    await expect(
      caller.addCustomModel({ modelId: "openai/gpt-5.5x", providerApiKey }),
    ).rejects.toMatchObject({
      code: "UNPROCESSABLE_CONTENT",
      message:
        'OpenAI has no model called "gpt-5.5x". Did you mean openai/gpt-5.5?',
    });
    await expect(
      caller.addCustomModel({ modelId: "openai/llama-9", providerApiKey }),
    ).rejects.toThrow(
      'OpenAI has no model called "llama-9". Copy the name from its model list.',
    );
    expect(savedIds()).toEqual([]);
  });

  it("saves it when the person says to add it anyway", async () => {
    lists("gpt-5.5");
    await caller.addCustomModel({
      modelId: "openai/gpt-5.5x",
      providerApiKey,
      anyway: true,
    });
    expect(savedIds()).toEqual(["openai/gpt-5.5x"]);
  });

  it("saves OpenRouter's suffixes, and its own models under their full name", async () => {
    lists("moonshotai/kimi-k3", "openrouter/auto");
    for (const modelId of [
      "openrouter/moonshotai/kimi-k3:nitro",
      "openrouter/auto",
    ]) {
      await caller.addCustomModel({ modelId, providerApiKey });
    }
    expect(savedIds()).toEqual([
      "openrouter/moonshotai/kimi-k3:nitro",
      "openrouter/openrouter/auto",
    ]);
  });

  it('takes the name it suggested, OpenRouter\'s "~" ids included', async () => {
    lists("~moonshotai/kimi-latest", "moonshotai/kimi-k3");
    await expect(
      caller.addCustomModel({
        modelId: "openrouter/moonshotai/kimi-latest",
        providerApiKey,
      }),
    ).rejects.toThrow("Did you mean openrouter/~moonshotai/kimi-latest?");
    await caller.addCustomModel({
      modelId: "openrouter/~moonshotai/kimi-latest",
      providerApiKey,
    });
    expect(savedIds()).toEqual(["openrouter/~moonshotai/kimi-latest"]);
  });

  it("saves the name as typed when the list can't be read", async () => {
    mocks.fetch
      .mockResolvedValueOnce(Response.json({ data: [] }))
      .mockResolvedValueOnce(new Response("down", { status: 503 }));
    await caller.addCustomModel({ modelId: "openai/gpt-5.5x", providerApiKey });
    expect(savedIds()).toEqual(["openai/gpt-5.5x"]);
  });

  it("doesn't question a model that is already saved with its key", async () => {
    lists("gpt-5.5");
    mocks.modelFindUnique.mockResolvedValue({ providerApiKey: "enc(key)" });
    await caller.addCustomModel({ modelId: "openai/gpt-5.5x", providerApiKey });
    expect(savedIds()).toEqual(["openai/gpt-5.5x"]);
  });

  it("checks one that was saved without a key once there is one", async () => {
    lists("gpt-5.5");
    mocks.modelFindUnique.mockResolvedValue({ providerApiKey: null });
    await expect(
      caller.addCustomModel({ modelId: "openai/gpt-5.5x", providerApiKey }),
    ).rejects.toThrow("Did you mean openai/gpt-5.5?");
    // Only its label is new.
    await caller.addCustomModel({ modelId: "openai/gpt-5.5x", label: "Mine" });
    expect(savedIds()).toEqual(["openai/gpt-5.5x"]);
  });

  it("checks a Claude name with the saved Claude key", async () => {
    mocks.instanceFindUnique.mockResolvedValue({
      id: "inst_1",
      anthropicApiKey: "enc(sk-ant-saved)",
      user: null,
    });
    lists("claude-sonnet-5-5", "claude-haiku-4-5-20251001");
    await expect(
      caller.addCustomModel({ modelId: "anthropic/claude-sonnet-5.5" }),
    ).rejects.toThrow("Did you mean anthropic/claude-sonnet-5-5?");
    expect(
      new Headers(mocks.fetch.mock.calls[0]?.[1]?.headers).get("x-api-key"),
    ).toBe("sk-ant-saved");

    await caller.addCustomModel({ modelId: "anthropic/claude-haiku-4-5" });
    expect(savedIds()).toEqual(["anthropic/claude-haiku-4-5"]);
  });

  it("asks for a key when there is none to check the name with", async () => {
    for (const [provider, name] of [
      ["openai", "OpenAI"],
      ["anthropic", "Anthropic"],
    ]) {
      await expect(
        caller.addCustomModel({ modelId: `${provider}/gpt-5.5x` }),
      ).rejects.toMatchObject({
        code: "UNPROCESSABLE_CONTENT",
        message: `Add your ${name} key first, so the name can be checked.`,
      });
    }
    expect(savedIds()).toEqual([]);
    await caller.addCustomModel({ modelId: "openai/gpt-5.5x", anyway: true });
    expect(savedIds()).toEqual(["openai/gpt-5.5x"]);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
