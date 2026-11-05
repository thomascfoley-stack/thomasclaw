import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LanguageModel } from "ai";
import { TRPCError } from "@trpc/server";

const mockEnv = vi.hoisted(() => ({
  env: {
    NODE_ENV: "test" as "development" | "test" | "production",
    DEEPSEEK_API_KEY: undefined as string | undefined,
    MOONSHOT_API_KEY: undefined as string | undefined,
    OPENROUTER_API_KEY: undefined as string | undefined,
    ANTHROPIC_API_KEY: undefined as string | undefined,
    OPENAI_API_KEY: undefined as string | undefined,
    GOOGLE_GENERATIVE_AI_API_KEY: undefined as string | undefined,
    COMPANY_EMAIL_DOMAINS: undefined as string | undefined,
    COMPANY_ALLOWED_EMAILS: undefined as string | undefined,
    COMPANY_NAME: undefined as string | undefined,
    RADAR_ALLOWED_EMAIL_DOMAINS: undefined as string | undefined,
    RADAR_ALLOWED_EMAILS: undefined as string | undefined,
    ALLOWED_EMAIL_DOMAINS: "hydradb.com" as string | undefined,
    ALLOWED_EMAILS: undefined as string | undefined,
    AUTH_DOMAIN_LOCK: "true" as "true" | "false" | undefined,
  },
}));

type InstanceRow = {
  anthropicApiKey: string | null;
  user: { email: string; emailVerified: boolean };
};

const mocks = vi.hoisted(() => ({
  instance: null as InstanceRow | null,
  instanceLookupFails: false,
}));

vi.mock("~/env", () => mockEnv);
vi.mock("~/server/clients/redis", () => ({ getRedis: () => null }));
vi.mock("~/server/clients/crypto", () => ({
  decryptSecret: (stored: string) => stored.replace(/^enc:/, ""),
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: {
      findUnique: async () => {
        if (mocks.instanceLookupFails) throw new Error("db down");
        return mocks.instance;
      },
    },
    customModel: { findUnique: async () => null },
  },
}));

import {
  instanceClaudeKey,
  resolveAgentModel,
  acceptsToolResultImages,
} from "./resolve-model";
import { getContextWindow } from "./context/context-window";
import { COMPANY_MODEL_IDS } from "../createInstance.schema";

const MEMBER = { email: "ana@hydradb.com", emailVerified: true };
const UNVERIFIED = { email: "bo@hydradb.com", emailVerified: false };
const OUTSIDER = { email: "cy@example.com", emailVerified: true };

const MODEL_LISTS: Record<string, string[]> = {
  "https://api.openai.com/v1/models": [
    "gpt-5.4-mini",
    "gpt-5.5",
    "gpt-5.5-pro",
    "gpt-5.5-2026-04-23",
    "gpt-5.6-sol",
  ],
  // Gemini's OpenAI-compatible list names models "models/<id>".
  "https://generativelanguage.googleapis.com/v1beta/openai/models": [
    "models/gemini-3.5-flash-lite",
    "models/gemini-3.6-flash",
    "models/gemini-3.8-flash",
    "models/gemini-3.8-flash-tts",
  ],
  "https://openrouter.ai/api/v1/models": [
    "openai/gpt-5.5",
    "google/gemini-3.6-flash",
    "google/gemini-3.8-flash",
    "google/gemini-3.8-flash:batch",
  ],
};

// The x-api-key of every Anthropic catalog request, to see whose key Claude
// ran on.
const anthropicKeysSeen: string[] = [];

const fetchMock = vi.fn<typeof fetch>();

function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (input instanceof URL) return input.href;
  return typeof input === "string" ? input : input.url;
}

beforeEach(() => {
  mockEnv.env.ANTHROPIC_API_KEY = undefined;
  mockEnv.env.OPENAI_API_KEY = undefined;
  mockEnv.env.GOOGLE_GENERATIVE_AI_API_KEY = undefined;
  mockEnv.env.OPENROUTER_API_KEY = undefined;
  mocks.instance = null;
  mocks.instanceLookupFails = false;
  anthropicKeysSeen.length = 0;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input, init) => {
    const url = urlOf(input);
    if (url.startsWith("https://api.anthropic.com/v1/models")) {
      const headers = new Headers(init?.headers);
      anthropicKeysSeen.push(headers.get("x-api-key") ?? "");
      return Response.json({
        data: [{ id: "claude-sonnet-5-5", display_name: "Claude Sonnet 5.5" }],
        has_more: false,
      });
    }
    const ids = MODEL_LISTS[url];
    if (!ids) return new Response("not found", { status: 404 });
    return Response.json({ object: "list", data: ids.map((id) => ({ id })) });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// The TRPCError a resolve fails with.
async function rejection(
  pending: Promise<LanguageModel>,
): Promise<{ code: string; message: string }> {
  try {
    await pending;
  } catch (error) {
    if (error instanceof TRPCError) {
      return { code: error.code, message: error.message };
    }
    throw error;
  }
  throw new Error("expected the model not to resolve");
}

function described(model: LanguageModel): {
  provider: string;
  modelId: string;
} {
  if (typeof model === "string") return { provider: "gateway", modelId: model };
  return { provider: model.provider, modelId: model.modelId };
}

describe("company slots", () => {
  it("refuses a non-member, even with every company key set", async () => {
    mockEnv.env.OPENAI_API_KEY = "sk-oai";
    mockEnv.env.OPENROUTER_API_KEY = "sk-or";
    for (const user of [OUTSIDER, UNVERIFIED]) {
      mocks.instance = { anthropicApiKey: null, user };
      const refused = await rejection(
        resolveAgentModel("inst_1", "company/gpt"),
      );
      expect(refused.code).toBe("PRECONDITION_FAILED");
      expect(refused.message).toContain("only for HydraDB employees");
    }
  });

  it("fails closed when the instance can't be looked up", async () => {
    mockEnv.env.OPENAI_API_KEY = "sk-oai";
    mocks.instanceLookupFails = true;
    await expect(
      resolveAgentModel("inst_1", "company/gpt"),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("tells a member when the owner hasn't set a key for it", async () => {
    mocks.instance = { anthropicApiKey: null, user: MEMBER };
    const refused = await rejection(
      resolveAgentModel("inst_1", "company/gemini-flash"),
    );
    expect(refused.code).toBe("PRECONDITION_FAILED");
    expect(refused.message).toContain("isn't set up yet");
  });

  it("serves a member the newest plain release on the provider's key", async () => {
    mockEnv.env.OPENAI_API_KEY = "sk-oai";
    mockEnv.env.GOOGLE_GENERATIVE_AI_API_KEY = "g-key";
    mocks.instance = { anthropicApiKey: null, user: MEMBER };

    expect(described(await resolveAgentModel("inst_1", "company/gpt"))).toEqual(
      { provider: "openai.responses", modelId: "gpt-5.5" },
    );
    expect(
      described(await resolveAgentModel("inst_1", "company/gpt-mini")),
    ).toEqual({ provider: "openai.responses", modelId: "gpt-5.4-mini" });
    expect(
      described(await resolveAgentModel("inst_1", "company/gemini-flash")),
    ).toEqual({
      provider: "google.generative-ai",
      modelId: "gemini-3.8-flash",
    });
    expect(
      described(await resolveAgentModel("inst_1", "company/gemini-flash-lite")),
    ).toEqual({
      provider: "google.generative-ai",
      modelId: "gemini-3.5-flash-lite",
    });
  });

  it("falls back to OpenRouter's Chat Completions route", async () => {
    mockEnv.env.OPENROUTER_API_KEY = "sk-or";
    mocks.instance = { anthropicApiKey: null, user: MEMBER };
    expect(
      described(await resolveAgentModel("inst_1", "company/gemini-flash")),
    ).toEqual({ provider: "openai.chat", modelId: "google/gemini-3.8-flash" });
  });

  it("sends tool-result images as text and keeps a 256K window", () => {
    for (const id of COMPANY_MODEL_IDS) {
      expect(acceptsToolResultImages(id)).toBe(false);
      expect(getContextWindow(id)).toBe(256_000);
    }
  });
});

describe("Claude keys", () => {
  it("runs a member without a key of their own on the company key", async () => {
    mockEnv.env.ANTHROPIC_API_KEY = "sk-ant-company-1";
    mocks.instance = { anthropicApiKey: null, user: MEMBER };
    expect(await instanceClaudeKey("inst_1")).toEqual({
      apiKey: "sk-ant-company-1",
      source: "company",
    });
    const model = await resolveAgentModel("inst_1", "claude-sonnet-5-5");
    expect(described(model).modelId).toBe("claude-sonnet-5-5");
    expect(anthropicKeysSeen).toEqual(["sk-ant-company-1"]);
  });

  it("always prefers the member's own key", async () => {
    mockEnv.env.ANTHROPIC_API_KEY = "sk-ant-company-2";
    mocks.instance = { anthropicApiKey: "enc:sk-ant-own-2", user: MEMBER };
    expect(await instanceClaudeKey("inst_1")).toEqual({
      apiKey: "sk-ant-own-2",
      source: "personal",
    });
    await resolveAgentModel("inst_1", "claude-sonnet-5-5");
    expect(anthropicKeysSeen).toEqual(["sk-ant-own-2"]);
  });

  it("keeps non-members on their own key and fails closed without one", async () => {
    mockEnv.env.ANTHROPIC_API_KEY = "sk-ant-company-3";
    mocks.instance = { anthropicApiKey: null, user: OUTSIDER };
    expect(await instanceClaudeKey("inst_1")).toBeNull();
    const refused = await rejection(
      resolveAgentModel("inst_1", "claude-sonnet-5-5"),
    );
    expect(refused.code).toBe("PRECONDITION_FAILED");
    expect(refused.message).toContain("Add your Anthropic API key");
    expect(anthropicKeysSeen).toEqual([]);

    mocks.instance = { anthropicApiKey: "enc:sk-ant-own-3", user: OUTSIDER };
    await resolveAgentModel("inst_1", "claude-sonnet-5-5");
    expect(anthropicKeysSeen).toEqual(["sk-ant-own-3"]);
  });

  it("fails closed for a member when no company key is set", async () => {
    mocks.instance = { anthropicApiKey: null, user: MEMBER };
    await expect(
      resolveAgentModel("inst_1", "claude-sonnet-5-5"),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});
