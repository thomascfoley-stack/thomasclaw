import {
  defaultSettingsMiddleware,
  wrapLanguageModel,
  type LanguageModel,
} from "ai";
import { TRPCError } from "@trpc/server";
import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { db } from "~/server/clients/db";
import { decryptSecret } from "~/server/clients/crypto";
import { findClaudeModel } from "~/server/clients/anthropic-models";
import { listProviderModelIds } from "~/server/clients/provider-models";
import { env } from "~/env";
import { newestInLine } from "./house-model-line";

// OpenAI-compatible providers (identical wire format, different base URL) - lets
// users bring DeepSeek, Kimi/Moonshot, OpenRouter, Groq, etc. with their own key.
const OPENAI_COMPATIBLE_BASE_URLS: Record<string, string> = {
  deepseek: "https://api.deepseek.com/v1",
  moonshot: "https://api.moonshot.ai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  groq: "https://api.groq.com/openai/v1",
  together: "https://api.together.xyz/v1",
  xai: "https://api.x.ai/v1",
  fireworks: "https://api.fireworks.ai/inference/v1",
};

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

// "House" models ride OWNER-funded keys - free to every user, billed to the
// owner. Each prefers its native provider key (if set), else the shared
// OpenRouter key.
// The "house/..." ids are stable routing keys stored on instances. A slot with
// a `follow` line serves the provider's newest release in that line, read live
// from the provider's /models list (house-model-line.ts), so every user
// upgrades when DeepSeek/Moonshot ship one; nativeModel/openrouterModel are
// its floor and what it serves if the list can't be read. Slots without
// `follow` stay pinned. Ids verified against the providers' live catalogs
// 2026-07-16.
const HOUSE_MODELS: Record<
  string,
  {
    nativeBaseURL: string;
    nativeModel: string;
    openrouterModel: string;
    follow?: { native: RegExp; openrouter: RegExp };
  }
> = {
  "house/kimi-k3": {
    nativeBaseURL: "https://api.moonshot.ai/v1",
    // Moonshot's flagship line (K3 launched 2026-07-16: 2.8T MoE, 1M ctx).
    nativeModel: "kimi-k3",
    openrouterModel: "moonshotai/kimi-k3",
    follow: {
      native: /^kimi-k(\d+(?:\.\d+)*)$/,
      openrouter: /^moonshotai\/kimi-k(\d+(?:\.\d+)*)$/,
    },
  },
  "house/deepseek": {
    nativeBaseURL: "https://api.deepseek.com/v1",
    nativeModel: "deepseek-v4-flash",
    openrouterModel: "deepseek/deepseek-v4-flash",
    follow: {
      native: /^deepseek-v(\d+(?:\.\d+)*)-flash$/,
      openrouter: /^deepseek\/deepseek-v(\d+(?:\.\d+)*)-flash$/,
    },
  },
  "house/deepseek-pro": {
    nativeBaseURL: "https://api.deepseek.com/v1",
    nativeModel: "deepseek-v4-pro",
    openrouterModel: "deepseek/deepseek-v4-pro",
    follow: {
      native: /^deepseek-v(\d+(?:\.\d+)*)-pro$/,
      openrouter: /^deepseek\/deepseek-v(\d+(?:\.\d+)*)-pro$/,
    },
  },
  "house/kimi-k2": {
    nativeBaseURL: "https://api.moonshot.ai/v1",
    // Moonshot's coding line (K2.7 Code: 256K ctx, ~30% fewer thinking tokens
    // than the k2.6 this used to pin).
    nativeModel: "kimi-k2.7-code",
    openrouterModel: "moonshotai/kimi-k2.7-code",
    follow: {
      native: /^kimi-k(\d+(?:\.\d+)*)-code$/,
      openrouter: /^moonshotai\/kimi-k(\d+(?:\.\d+)*)-code$/,
    },
  },
  "house/kimi-k2.7-highspeed": {
    nativeBaseURL: "https://api.moonshot.ai/v1",
    // The coding line served ~180-260 tok/s at 2x the price. OpenRouter
    // doesn't carry the highspeed tier - the fallback serves the standard
    // variant (same model, slower).
    nativeModel: "kimi-k2.7-code-highspeed",
    openrouterModel: "moonshotai/kimi-k2.7-code",
    follow: {
      native: /^kimi-k(\d+(?:\.\d+)*)-code-highspeed$/,
      openrouter: /^moonshotai\/kimi-k(\d+(?:\.\d+)*)-code$/,
    },
  },
  "house/kimi-k2.6": {
    nativeBaseURL: "https://api.moonshot.ai/v1",
    nativeModel: "kimi-k2.6",
    openrouterModel: "moonshotai/kimi-k2.6",
  },
  "house/kimi-k2.5": {
    nativeBaseURL: "https://api.moonshot.ai/v1",
    nativeModel: "kimi-k2.5",
    openrouterModel: "moonshotai/kimi-k2.5",
  },
};

export function isHouseModel(modelId: string): boolean {
  return modelId in HOUSE_MODELS;
}

// Whether the model gets a tool result's images as images. Only the Anthropic
// provider is known to send them that way; @ai-sdk/openai's Chat Completions
// path (house models, OpenAI-compatible customs) JSON-stringifies them into
// base64 text. Bare ids are Claude presets (resolveAgentModel).
export function acceptsToolResultImages(modelId: string): boolean {
  if (isHouseModel(modelId)) return false;
  const slash = modelId.indexOf("/");
  if (slash === -1) return true;
  return modelId.slice(0, slash).toLowerCase() === "anthropic";
}

function houseNativeKey(modelId: string): string | undefined {
  if (modelId.startsWith("house/deepseek")) return env.DEEPSEEK_API_KEY;
  if (modelId.startsWith("house/kimi")) return env.MOONSHOT_API_KEY;
  return undefined;
}

type HouseRoute = {
  baseURL: string;
  apiKey: string;
  pinnedModel: string;
  line: RegExp | undefined;
};

// The owner-funded route for a house model id: the native provider key if
// set, else the shared OpenRouter key; null when neither is configured (or
// the id is not a house model).
function houseRoute(modelId: string): HouseRoute | null {
  const slot = HOUSE_MODELS[modelId];
  if (!slot) return null;
  const nativeKey = houseNativeKey(modelId);
  if (nativeKey) {
    return {
      baseURL: slot.nativeBaseURL,
      apiKey: nativeKey,
      pinnedModel: slot.nativeModel,
      line: slot.follow?.native,
    };
  }
  if (env.OPENROUTER_API_KEY) {
    return {
      baseURL: OPENROUTER_BASE_URL,
      apiKey: env.OPENROUTER_API_KEY,
      pinnedModel: slot.openrouterModel,
      line: slot.follow?.openrouter,
    };
  }
  return null;
}

// The provider model a route serves now: the newest in its line, else pinned.
async function currentModel(route: HouseRoute): Promise<string> {
  if (!route.line) return route.pinnedModel;
  const available = await listProviderModelIds(route.baseURL, route.apiKey);
  return newestInLine(route.pinnedModel, route.line, available);
}

function houseLanguageModel(
  route: HouseRoute,
  providerModelId: string,
): { model: LanguageModel; providerModelId: string } {
  // .chat() = Chat Completions API. The default callable uses the OpenAI
  // Responses API (/v1/responses), which DeepSeek/Moonshot don't implement.
  return {
    model: createOpenAI({ apiKey: route.apiKey, baseURL: route.baseURL }).chat(
      providerModelId,
    ),
    providerModelId,
  };
}

// A house model on its PINNED provider model. Never throws. Radar's
// signal-quality judge (docs/competitor-radar.md 4.9) uses this so its scoring
// doesn't shift under it when a provider ships a new release; chat uses
// resolveCurrentHouseModel.
export function resolveHouseModel(
  modelId: string,
): { model: LanguageModel; providerModelId: string } | null {
  const route = houseRoute(modelId);
  return route ? houseLanguageModel(route, route.pinnedModel) : null;
}

// A house model on the newest release in its line. Never throws.
export async function resolveCurrentHouseModel(
  modelId: string,
): Promise<{ model: LanguageModel; providerModelId: string } | null> {
  const route = houseRoute(modelId);
  return route ? houseLanguageModel(route, await currentModel(route)) : null;
}

// The provider model each house slot serves right now, for the pickers'
// labels. A slot with no key configured reports its pinned native model.
export async function currentHouseProviderModelId(
  modelId: string,
): Promise<string | null> {
  const route = houseRoute(modelId);
  if (route) return currentModel(route);
  return HOUSE_MODELS[modelId]?.nativeModel ?? null;
}

// First-party + OpenAI-compatible providers we can call directly with a user's key.
function directModel(
  provider: string,
  bareModel: string,
  apiKey: string,
): LanguageModel | null {
  switch (provider) {
    case "openai":
      return createOpenAI({ apiKey })(bareModel);
    case "anthropic":
      return createAnthropic({ apiKey })(bareModel);
    case "google":
      return createGoogleGenerativeAI({ apiKey })(bareModel);
    default: {
      // OpenAI-compatible providers only implement Chat Completions, not the
      // OpenAI Responses API - use .chat() so we hit /v1/chat/completions.
      const baseURL = OPENAI_COMPATIBLE_BASE_URLS[provider];
      return baseURL ? createOpenAI({ apiKey, baseURL }).chat(bareModel) : null;
    }
  }
}

// Claude ids newer than the installed @ai-sdk/anthropic get its unknown-model
// defaults: a 4,096-token output cap, and structured output via a forced JSON
// tool (a 400 on models that reject forced tool_choice). Apply the catalog's
// real limits instead; ids it doesn't know keep the SDK defaults.
async function claudeModel(
  apiKey: string,
  modelId: string,
): Promise<LanguageModel> {
  const base = createAnthropic({ apiKey })(modelId);
  const info = await findClaudeModel(apiKey, modelId);
  if (!info) return base;
  return wrapLanguageModel({
    model: base,
    middleware: defaultSettingsMiddleware({
      settings: {
        ...(info.maxOutputTokens && { maxOutputTokens: info.maxOutputTokens }),
        ...(info.supportsStructuredOutput && {
          providerOptions: {
            anthropic: { structuredOutputMode: "outputFormat" },
          },
        }),
      },
    }),
  });
}

// The instance's own Anthropic key (decrypted), or null. Never throws.
export async function instanceAnthropicKey(
  instanceId: string,
): Promise<string | null> {
  try {
    const inst = await db.composioClawInstance.findUnique({
      where: { id: instanceId },
      select: { anthropicApiKey: true },
    });
    return inst?.anthropicApiKey ? decryptSecret(inst.anthropicApiKey) : null;
  } catch {
    return null;
  }
}

function missingKey(message: string): never {
  throw new TRPCError({ code: "PRECONDITION_FAILED", message });
}

// Single source of truth for turning a model id into an AI-SDK model. House
// models (the default) are the one owner-funded path - free to every user.
// Everything else bills to the USER: bare Claude presets use the instance's
// own Anthropic key; provider-prefixed custom models use their own BYO key
// (Anthropic customs may fall back to the instance Anthropic key). If no user
// key is available we fail closed so nobody rides the owner's spend beyond
// the house models.
export async function resolveAgentModel(
  instanceId: string,
  modelId: string,
): Promise<LanguageModel> {
  // House models: owner-funded, free to all users. Checked first so "house/..."
  // isn't treated as a BYO custom model below. Prefer the native provider key;
  // fall back to the shared OpenRouter key.
  if (isHouseModel(modelId)) {
    const house = await resolveCurrentHouseModel(modelId);
    if (house) return house.model;
    missingKey(
      "This house model isn't set up yet - the owner needs to add its API key.",
    );
  }

  if (modelId.includes("/")) {
    const slash = modelId.indexOf("/");
    const provider = modelId.slice(0, slash).toLowerCase();
    const bareModel = modelId.slice(slash + 1);

    const row = await db.customModel.findUnique({
      where: { instanceId_modelId: { instanceId, modelId } },
      select: { providerApiKey: true },
    });

    let apiKey: string | null = null;
    try {
      apiKey = row?.providerApiKey ? decryptSecret(row.providerApiKey) : null;
    } catch (err) {
      // A stored key that won't decrypt (corrupt row / wrong ENCRYPTION_KEY)
      // shouldn't be silently indistinguishable from "no key set".
      console.error(
        `[resolve-model] failed to decrypt provider key for ${modelId}`,
        err instanceof Error ? err.message : err,
      );
      apiKey = null;
    }
    // Anthropic custom ids can reuse the instance's Anthropic key.
    if (!apiKey && provider === "anthropic") {
      apiKey = await instanceAnthropicKey(instanceId);
    }
    if (!apiKey) {
      missingKey(
        `Add your ${provider} API key for "${modelId}" in Settings to use this model.`,
      );
    }
    if (provider === "anthropic") return claudeModel(apiKey, bareModel);
    const direct = directModel(provider, bareModel, apiKey);
    if (direct) return direct;
    missingKey(
      `"${provider}" isn't a supported provider. Use one of: openai, anthropic, google, deepseek, moonshot, openrouter, groq, together, xai, fireworks.`,
    );
  }

  // Bare Claude preset → instance's own Anthropic key. No gateway fallback.
  const apiKey = await instanceAnthropicKey(instanceId);
  if (!apiKey) {
    missingKey("Add your Anthropic API key in Settings to start chatting.");
  }
  return claudeModel(apiKey, modelId);
}
