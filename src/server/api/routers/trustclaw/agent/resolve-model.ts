import {
  defaultSettingsMiddleware,
  wrapLanguageModel,
  type ImageModel,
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
import { companyName, isCompanyMember } from "~/server/company/access";
import type { RadarUserLike } from "~/server/radar/access";
import { env } from "~/env";
import { newestInLine } from "./house-model-line";
import {
  deepseekDefaults,
  kimiFetch,
  noRetryWithoutCredit,
  optionalToolFields,
  ownLimitWhenRefused,
  schemaInPrompt,
} from "./provider-middleware";
import {
  chooseClaudeKey,
  claudeKeySource,
  companyModelGate,
  companyPinnedModel,
  companyRoute,
  isCompanyModel,
  type ClaudeKey,
  type CompanyRoute,
  type ModelKeySource,
} from "./company-models";
import type { CompanyModelId } from "../createInstance.schema";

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

// The two background judges, Radar's signal quality and the SDR's reply reader,
// run on the deployment's own keys, each preferring its native provider key,
// else the shared OpenRouter key. Both features are closed to everyone but the
// deployment's own team (radar/access.ts, sdr/access.ts). Nothing a user's own
// agent does may resolve through here.
const JUDGE_MODELS: Record<
  string,
  {
    nativeBaseURL: string;
    nativeKey: () => string | undefined;
    nativeModel: string;
    openrouterModel: string;
  }
> = {
  "house/kimi-k3": {
    nativeBaseURL: "https://api.moonshot.ai/v1",
    nativeKey: () => env.MOONSHOT_API_KEY,
    nativeModel: "kimi-k3",
    openrouterModel: "moonshotai/kimi-k3",
  },
  "house/deepseek": {
    nativeBaseURL: "https://api.deepseek.com/v1",
    nativeKey: () => env.DEEPSEEK_API_KEY,
    nativeModel: "deepseek-v4-flash",
    openrouterModel: "deepseek/deepseek-v4-flash",
  },
};

// The "house/..." ids were free models on the deployment's keys. They are gone:
// everyone brings their own key. Agents saved on one still carry the id until
// their owner picks a model.
export function isHouseModel(modelId: string): boolean {
  return modelId.startsWith("house/");
}

// Providers reached through the Chat Completions API, which takes no PDF parts
// and no Anthropic caching options.
export function usesChatCompletions(modelId: string): boolean {
  const provider = modelId.slice(0, modelId.indexOf("/")).toLowerCase();
  return provider in OPENAI_COMPATIBLE_BASE_URLS;
}

// Whether the model gets a tool result's images as images. Only the Anthropic
// provider is known to send them that way; @ai-sdk/openai's Chat Completions
// path (OpenAI-compatible customs) JSON-stringifies them into base64 text, and the company GPT/Gemini slots aren't verified. Bare ids are
// Claude presets (resolveAgentModel), on the user's key or the company's.
export function acceptsToolResultImages(modelId: string): boolean {
  const slash = modelId.indexOf("/");
  if (slash === -1) return true;
  return modelId.slice(0, slash).toLowerCase() === "anthropic";
}

// The provider model a route serves now: the newest in its line, else pinned.
async function currentModel(route: {
  modelsBaseURL: string;
  apiKey: string;
  pinnedModel: string;
  line: RegExp | undefined;
}): Promise<string> {
  if (!route.line) return route.pinnedModel;
  const available = await listProviderModelIds(
    route.modelsBaseURL,
    route.apiKey,
  );
  return newestInLine(route.pinnedModel, route.line, available);
}

// A judge on its pinned provider model, or null when the deployment has no key
// for it. Pinned so its scoring doesn't shift when a provider ships a release.
// Never throws.
export function resolveJudgeModel(
  modelId: string,
): { model: LanguageModel; providerModelId: string } | null {
  const slot = JUDGE_MODELS[modelId];
  if (!slot) return null;
  const nativeKey = slot.nativeKey();
  const apiKey = nativeKey ?? env.OPENROUTER_API_KEY;
  if (!apiKey) return null;
  const providerModelId = nativeKey ? slot.nativeModel : slot.openrouterModel;
  return {
    // .chat() = Chat Completions API: these providers don't implement the
    // Responses API that the default callable uses.
    model: createOpenAI({
      apiKey,
      baseURL: nativeKey ? slot.nativeBaseURL : OPENROUTER_BASE_URL,
    }).chat(providerModelId),
    providerModelId,
  };
}

// First-party + OpenAI-compatible providers we can call directly with a user's key.
function directModel(
  provider: string,
  bareModel: string,
  apiKey: string,
): LanguageModel | null {
  switch (provider) {
    case "openai":
      return wrapLanguageModel({
        model: createOpenAI({ apiKey })(bareModel),
        middleware: [
          optionalToolFields,
          noRetryWithoutCredit,
          ownLimitWhenRefused,
        ],
      });
    case "anthropic":
      return createAnthropic({ apiKey })(bareModel);
    case "google":
      return wrapLanguageModel({
        model: createGoogleGenerativeAI({ apiKey })(bareModel),
        middleware: [noRetryWithoutCredit, ownLimitWhenRefused],
      });
    default: {
      // OpenAI-compatible providers only implement Chat Completions, not the
      // OpenAI Responses API - use .chat() so we hit /v1/chat/completions.
      const baseURL = OPENAI_COMPATIBLE_BASE_URLS[provider];
      if (!baseURL) return null;
      return wrapLanguageModel({
        model: createOpenAI({
          apiKey,
          baseURL,
          ...(provider === "moonshot" && { fetch: kimiFetch }),
        }).chat(bareModel),
        middleware:
          provider === "deepseek"
            ? [deepseekDefaults, schemaInPrompt]
            : [noRetryWithoutCredit, ownLimitWhenRefused],
      });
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

// The company keys from env, for the company slots (company-models.ts).
function companyRouteFor(modelId: CompanyModelId): CompanyRoute | null {
  return companyRoute(modelId, {
    openai: env.OPENAI_API_KEY,
    google: env.GOOGLE_GENERATIVE_AI_API_KEY,
    openrouter: env.OPENROUTER_API_KEY,
  });
}

// Whether the owner set a key that can serve this company slot.
export function isCompanyModelConfigured(modelId: CompanyModelId): boolean {
  return companyRouteFor(modelId) !== null;
}

// The settings/onboarding check for saving a company slot: throws FORBIDDEN
// for a non-member and PRECONDITION_FAILED when no key can serve it.
export function assertCompanyModelSelectable(
  modelId: CompanyModelId,
  member: boolean,
): void {
  const gate = companyModelGate({
    member,
    configured: isCompanyModelConfigured(modelId),
  });
  if (gate === "not_member") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `That model is only for ${companyName()} employees.`,
    });
  }
  if (gate === "not_configured") {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "That company model isn't set up yet.",
    });
  }
}

// A company slot on the newest release in its line. Never throws. Callers
// gate on membership first (resolveAgentModel, getCompanyModels).
export async function resolveCurrentCompanyModel(
  modelId: CompanyModelId,
): Promise<{ model: LanguageModel; providerModelId: string } | null> {
  const route = companyRouteFor(modelId);
  if (!route) return null;
  const providerModelId = await currentModel(route);
  const model = directModel(route.provider, providerModelId, route.apiKey);
  return model ? { model, providerModelId } : null;
}

// The provider model a company slot serves right now, for the pickers.
export async function currentCompanyProviderModelId(
  modelId: CompanyModelId,
): Promise<string> {
  const route = companyRouteFor(modelId);
  return route ? currentModel(route) : companyPinnedModel(modelId);
}

// The Anthropic key a user's Claude runs on: their own, else the company's
// for a member, else none. Never returns the key to a client.
export function claudeKeyFor(
  user: RadarUserLike | null | undefined,
  personalKey: string | null,
): ClaudeKey | null {
  return chooseClaudeKey({
    personalKey,
    companyKey: env.ANTHROPIC_API_KEY,
    member: isCompanyMember(user),
  });
}

// The same answer when only whether a personal key is stored is known.
export function claudeKeySourceFor(
  user: RadarUserLike | null | undefined,
  hasPersonalKey: boolean,
): ModelKeySource | null {
  return claudeKeySource({
    hasPersonalKey,
    companyKeySet: !!env.ANTHROPIC_API_KEY,
    member: isCompanyMember(user),
  });
}

function decryptOrNull(stored: string | null | undefined): string | null {
  try {
    return stored ? decryptSecret(stored) : null;
  } catch {
    return null;
  }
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
    return decryptOrNull(inst?.anthropicApiKey);
  } catch {
    return null;
  }
}

// Whose keys an instance's runs may use: its own Anthropic key and its user
// (for company membership). A failed lookup has neither, so it fails closed.
// Never throws.
async function instanceKeyContext(instanceId: string): Promise<{
  personalKey: string | null;
  user: RadarUserLike | null;
}> {
  try {
    const inst = await db.composioClawInstance.findUnique({
      where: { id: instanceId },
      select: {
        anthropicApiKey: true,
        user: { select: { email: true, emailVerified: true } },
      },
    });
    return {
      personalKey: decryptOrNull(inst?.anthropicApiKey),
      user: inst?.user ?? null,
    };
  } catch {
    return { personalKey: null, user: null };
  }
}

// The Anthropic key an instance's Claude runs on (claudeKeyFor), or null.
export async function instanceClaudeKey(
  instanceId: string,
): Promise<ClaudeKey | null> {
  const { personalKey, user } = await instanceKeyContext(instanceId);
  return claudeKeyFor(user, personalKey);
}

function missingKey(message: string): never {
  throw new TRPCError({ code: "PRECONDITION_FAILED", message });
}

// Single source of truth for turning a model id into an AI-SDK model. Every
// run is paid for by the user's own key. Company slots (company-models.ts) run
// on the company's keys for company members only. Bare Claude presets use the
// instance's own Anthropic key, else the company's for a member;
// provider-prefixed custom models use their own key (Anthropic customs may fall
// back to the instance's Claude key). With no usable key we fail closed, so
// nobody rides the deployment owner's spend.
export async function resolveAgentModel(
  instanceId: string,
  modelId: string,
): Promise<LanguageModel> {
  if (isHouseModel(modelId)) {
    missingKey("Add your own AI key in Settings to start chatting.");
  }

  // Company slots: members only, on the company's keys. Checked before the
  // custom-model branch, which would treat "company/..." as a BYO id.
  if (isCompanyModel(modelId)) {
    const { user } = await instanceKeyContext(instanceId);
    const gate = companyModelGate({
      member: isCompanyMember(user),
      configured: isCompanyModelConfigured(modelId),
    });
    if (gate === "not_member") {
      missingKey(
        `This model runs on ${companyName()}'s key and is only for ${companyName()} employees - pick another model in Settings.`,
      );
    }
    const company =
      gate === "ok" ? await resolveCurrentCompanyModel(modelId) : null;
    if (company) return company.model;
    missingKey(
      "This company model isn't set up yet - the owner needs to add its API key.",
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
    // Anthropic custom ids can reuse the instance's Claude key (its own, else
    // the company's for a member).
    if (!apiKey && provider === "anthropic") {
      apiKey = (await instanceClaudeKey(instanceId))?.apiKey ?? null;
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

  // Bare Claude preset → the instance's own Anthropic key, else the company's
  // for a member. No gateway fallback.
  const claudeKey = await instanceClaudeKey(instanceId);
  if (!claudeKey) {
    missingKey(
      "Add an AI key in Settings to start chatting, or pick a model you have a key for.",
    );
  }
  return claudeModel(claudeKey.apiKey, modelId);
}

// What generate_image draws with: the user's own OpenAI key, from any OpenAI
// model they connected. Null without one, never the deployment's account.
export async function resolveImageModel(
  instanceId: string,
): Promise<ImageModel | null> {
  const row = await db.customModel.findFirst({
    where: { instanceId, provider: "openai", providerApiKey: { not: null } },
    select: { providerApiKey: true },
  });
  if (!row?.providerApiKey) return null;
  try {
    const apiKey = decryptSecret(row.providerApiKey);
    return createOpenAI({ apiKey }).image("gpt-image-2.6-flare");
  } catch (err) {
    console.error(
      "[resolve-model] failed to decrypt the OpenAI key",
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}
