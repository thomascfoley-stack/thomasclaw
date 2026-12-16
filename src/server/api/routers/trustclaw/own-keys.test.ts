import { beforeEach, describe, expect, it, vi } from "vitest";

// Everyone brings their own key: nothing a user does may run on a key the
// deployment pays for.

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  instanceUpdate: vi.fn(),
  customModelFindUnique: vi.fn(),
  customModelFindFirst: vi.fn(),
  customModelUpsert: vi.fn(),
  customModelUpdateMany: vi.fn(),
  transaction: vi.fn(),
  getSession: vi.fn(),
  synthesizeSpeech: vi.fn(),
  onboardingFindUnique: vi.fn(),
  onboardingUpdateMany: vi.fn(),
  fetch: vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(),
}));

vi.mock("~/env", () => ({
  env: {
    DEEPSEEK_API_KEY: "owner-deepseek",
    MOONSHOT_API_KEY: "owner-moonshot",
    OPENROUTER_API_KEY: "owner-openrouter",
  },
}));
vi.mock("~/server/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("~/server/company/access", () => ({
  companyName: () => "Company",
  isCompanyMember: () => false,
  isCompanyUserId: () => Promise.resolve(false),
}));
vi.mock("~/server/clients/crypto", () => ({
  encryptSecret: (value: string) => `enc(${value})`,
  decryptSecret: (value: string) => value.slice(4, -1),
}));
vi.mock("~/server/clients/smallest", () => ({
  synthesizeSpeech: mocks.synthesizeSpeech,
  resolveSmallestVoice: () => "voice",
}));
vi.mock("./activity-memory", () => ({ recordActivity: vi.fn() }));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: {
      findUnique: mocks.instanceFindUnique,
      update: mocks.instanceUpdate,
    },
    customModel: {
      findUnique: mocks.customModelFindUnique,
      findFirst: mocks.customModelFindFirst,
      upsert: mocks.customModelUpsert,
      updateMany: mocks.customModelUpdateMany,
    },
    onboardingState: {
      findUnique: mocks.onboardingFindUnique,
      updateMany: mocks.onboardingUpdateMany,
    },
    $transaction: mocks.transaction,
  },
}));

import { POST as speak } from "~/app/api/voice/tts/route";
import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { getContextWindow } from "./agent/context/context-window";
import {
  resolveAgentModel,
  resolveImageModel,
  usesChatCompletions,
} from "./agent/resolve-model";
import { completeOnboarding } from "./completeOnboarding";
import { connectProvider } from "./connectProvider";
import { createInstanceInput, DEFAULT_MODEL } from "./createInstance.schema";
import { getClaudeModels } from "./getClaudeModels";
import { setAnthropicApiKey } from "./setAnthropicApiKey";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;
const caller = createCallerFactory(
  router({
    completeOnboarding,
    connectProvider,
    getClaudeModels,
    setAnthropicApiKey,
  }),
)({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

const KEY = "sk-the-users-own-key-123456";
const models = (...ids: string[]) =>
  Response.json({ data: ids.map((id) => ({ id })) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.instanceFindUnique.mockResolvedValue({
    id: "inst_1",
    anthropicModel: "house/kimi-k3",
  });
});

describe("the retired free models", () => {
  it("ask for a key even where the deployment still has one", async () => {
    for (const id of ["house/kimi-k3", "house/deepseek"]) {
      await expect(resolveAgentModel("inst_1", id)).rejects.toThrow(
        "Add your own AI key in Settings to start chatting.",
      );
    }
  });

  it("are not what a new agent starts on", () => {
    expect(DEFAULT_MODEL).toMatch(/^claude-/);
  });

  it("don't stop an already open setup page from creating its agent", () => {
    const create = (anthropicModel: string) =>
      createInstanceInput.safeParse({ anthropicModel });
    expect(create("house/kimi-k3").data).toEqual({
      anthropicModel: DEFAULT_MODEL,
    });
    expect(create("claude-opus-5-5").data).toEqual({
      anthropicModel: "claude-opus-5-5",
    });
    expect(create("openai/gpt-5.5").success).toBe(false);
  });

  it("give way to Claude when a Claude key is saved", async () => {
    mocks.fetch.mockResolvedValue(models("claude-sonnet-5-5"));
    await caller.setAnthropicApiKey({ apiKey: `sk-ant-${KEY}` });
    expect(mocks.instanceUpdate.mock.calls[0]?.[0]).toMatchObject({
      data: { anthropicModel: DEFAULT_MODEL },
    });

    mocks.instanceFindUnique.mockResolvedValue({
      id: "inst_1",
      anthropicModel: "openai/gpt-5.5",
    });
    await caller.setAnthropicApiKey({ apiKey: `sk-ant-${KEY}` });
    const kept = mocks.instanceUpdate.mock.calls[1]?.[0] as { data: object };
    expect(kept.data).not.toHaveProperty("anthropicModel");
  });
});

describe("a Claude key Anthropic turns down", () => {
  it("is refused without signing the user out, and not saved", async () => {
    mocks.fetch.mockResolvedValue(new Response("no", { status: 401 }));
    await expect(
      caller.setAnthropicApiKey({ apiKey: `sk-ant-${KEY}` }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.instanceUpdate).not.toHaveBeenCalled();
  });
});

describe("connectProvider", () => {
  it("checks the key, then runs the agent on that provider's newest main model", async () => {
    mocks.fetch.mockImplementation(() =>
      Promise.resolve(models("gpt-5.5", "gpt-5.7", "gpt-5.7-mini", "gpt-4.1")),
    );
    await expect(
      caller.connectProvider({ provider: "openai", apiKey: KEY }),
    ).resolves.toEqual({ modelId: "openai/gpt-5.7", label: "GPT 5.7" });

    for (const [, init] of mocks.fetch.mock.calls) {
      expect(new Headers(init?.headers).get("authorization")).toBe(
        `Bearer ${KEY}`,
      );
    }
    expect(mocks.customModelUpsert.mock.calls[0]?.[0]).toMatchObject({
      create: {
        instanceId: "inst_1",
        modelId: "openai/gpt-5.7",
        provider: "openai",
        providerApiKey: `enc(${KEY})`,
      },
    });
    expect(mocks.instanceUpdate.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "inst_1" },
      data: { anthropicModel: "openai/gpt-5.7" },
    });
  });

  it("saves nothing when the provider turns the key down", async () => {
    mocks.fetch.mockResolvedValue(new Response("no", { status: 401 }));
    await expect(
      caller.connectProvider({ provider: "deepseek", apiKey: KEY }),
    ).rejects.toMatchObject({
      // UNAUTHORIZED would send the user to the login page.
      code: "BAD_REQUEST",
      message: "DeepSeek rejected this API key. Double-check and try again.",
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.customModelUpsert).not.toHaveBeenCalled();
  });

  it("runs any other provider on the model the user named", async () => {
    mocks.fetch.mockImplementation(() =>
      Promise.resolve(models("moonshotai/kimi-k3", "openrouter/auto")),
    );
    const connect = (model: string) =>
      caller.connectProvider({ provider: "openrouter", apiKey: KEY, model });

    for (const typed of ["moonshotai/kimi-k3", "openrouter/moonshotai/kimi-k3"])
      await expect(connect(typed)).resolves.toMatchObject({
        modelId: "openrouter/moonshotai/kimi-k3",
      });
    // OpenRouter's own models carry its name.
    await expect(connect("openrouter/auto")).resolves.toMatchObject({
      modelId: "openrouter/openrouter/auto",
    });
  });

  it("catches a misspelled model before it is saved", async () => {
    mocks.fetch.mockImplementation(() => Promise.resolve(models("grok-4.7")));
    await expect(
      caller.connectProvider({
        provider: "xai",
        apiKey: KEY,
        model: "grok-47",
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message:
        'xAI has no model called "grok-47". Copy the name from its model list.',
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});

describe("the Claude models offered", () => {
  const offered = async () =>
    (await caller.getClaudeModels()).models.map((m) => m.value);

  it("are the newest of each kind, plus the one in use", async () => {
    mocks.instanceFindUnique.mockResolvedValue({
      id: "inst_1",
      anthropicModel: "claude-opus-5",
      agentAModel: null,
      anthropicApiKey: `enc(sk-ant-${KEY})`,
    });
    mocks.fetch.mockResolvedValue(
      Response.json({
        data: [
          "claude-opus-5-5",
          "claude-sonnet-5-5",
          "claude-opus-5",
          "claude-sonnet-5",
          "claude-3-haiku-20240307",
        ].map((id) => ({ id, display_name: id })),
        has_more: false,
      }),
    );
    await expect(offered()).resolves.toEqual([
      "claude-opus-5-5",
      "claude-opus-5",
      "claude-sonnet-5-5",
    ]);
  });

  it("are only the one in use without a Claude key", async () => {
    mocks.instanceFindUnique.mockResolvedValue({
      id: "inst_1",
      anthropicModel: DEFAULT_MODEL,
      agentAModel: null,
      anthropicApiKey: null,
    });
    await expect(offered()).resolves.toEqual([DEFAULT_MODEL]);
  });
});

describe("finishing setup", () => {
  it("makes the agent who the answers say it is", async () => {
    mocks.onboardingFindUnique.mockResolvedValue({
      name: "Ziggy",
      writingStyle: "professional",
      funWritingStyle: null,
      personality: "sassy",
      emoji: "💎",
      lore: null,
    });
    await caller.completeOnboarding();
    const { data } = mocks.instanceUpdate.mock.calls[0]?.[0] as {
      data: { identityPrompt: string; soulPrompt: string };
    };
    expect(data.identityPrompt).toContain("**Name:** Ziggy");
    expect(data.soulPrompt).toContain("You are Ziggy 💎, a sassy & bold");
  });

  // The wizard loads the app on success, which would bring it back here.
  it("doesn't finish without an agent, or before it has the answers", async () => {
    mocks.instanceFindUnique.mockResolvedValueOnce(null);
    await expect(caller.completeOnboarding()).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    mocks.onboardingFindUnique.mockRejectedValueOnce(new Error("down"));
    await expect(caller.completeOnboarding()).rejects.toThrow();
    expect(mocks.onboardingUpdateMany).not.toHaveBeenCalled();

    mocks.onboardingFindUnique.mockResolvedValueOnce(null);
    await caller.completeOnboarding();
    expect(mocks.onboardingUpdateMany).toHaveBeenCalledWith({
      where: { userId: "user_1" },
      data: { redoRequested: false },
    });
  });
});

describe("models that aren't Claude", () => {
  it("are told apart by how they are called and how much they hold", () => {
    expect(usesChatCompletions("moonshot/kimi-k3")).toBe(true);
    expect(usesChatCompletions("claude-sonnet-5-5")).toBe(false);
    expect(getContextWindow("deepseek/deepseek-v4-pro")).toBe(256_000);
    expect(getContextWindow("moonshot/kimi-k3")).toBe(256_000);
    expect(getContextWindow("claude-sonnet-5-5")).toBe(200_000);
  });
});

describe("drawing pictures", () => {
  it("uses the user's own OpenAI key, or nothing", async () => {
    mocks.customModelFindFirst.mockResolvedValue(null);
    await expect(resolveImageModel("inst_1")).resolves.toBeNull();
    mocks.customModelFindFirst.mockResolvedValue({
      providerApiKey: `enc(${KEY})`,
    });
    await expect(resolveImageModel("inst_1")).resolves.toMatchObject({
      modelId: "gpt-image-2.6-flare",
    });
    expect(mocks.customModelFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { instanceId: "inst_1", provider: "openai" },
    });
  });
});

describe("reading aloud", () => {
  const ask = () =>
    speak(
      new Request("https://claw.test/api/voice/tts", {
        method: "POST",
        body: JSON.stringify({ text: "Hello" }),
      }),
    );

  it("uses the user's own voice key, and stays silent without one", async () => {
    mocks.getSession.mockResolvedValue({ user: { id: "user_1" } });
    mocks.synthesizeSpeech.mockResolvedValue(new Uint8Array([1]));
    mocks.instanceFindUnique.mockResolvedValue({
      voiceApiKey: null,
      voiceId: null,
    });
    expect((await ask()).status).toBe(412);
    expect(mocks.synthesizeSpeech).not.toHaveBeenCalled();

    mocks.instanceFindUnique.mockResolvedValue({
      voiceApiKey: "enc(mine)",
      voiceId: null,
    });
    expect((await ask()).status).toBe(200);
    expect(mocks.synthesizeSpeech.mock.calls[0]?.[0]).toMatchObject({
      apiKey: "mine",
    });
  });
});
