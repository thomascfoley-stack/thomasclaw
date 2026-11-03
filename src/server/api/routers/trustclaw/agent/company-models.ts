import {
  COMPANY_MODEL_IDS,
  type CompanyModelId,
} from "../createInstance.schema";

// Company-funded models: what employees get on the company's keys, and the
// pure decisions about whose key a model runs on. resolve-model.ts reads the
// env and the database and calls these.

export type ModelKeySource = "personal" | "company";

export type ClaudeKey = { apiKey: string; source: ModelKeySource };

// Claude: the user's own Anthropic key always wins; a company member without
// one runs on the company key; everyone else has no key (fail closed).
export function chooseClaudeKey(params: {
  personalKey: string | null;
  companyKey: string | null | undefined;
  member: boolean;
}): ClaudeKey | null {
  if (params.personalKey) {
    return { apiKey: params.personalKey, source: "personal" };
  }
  if (params.member && params.companyKey) {
    return { apiKey: params.companyKey, source: "company" };
  }
  return null;
}

// The same rule when only the presence of a stored key is known (no decrypt).
export function claudeKeySource(params: {
  hasPersonalKey: boolean;
  companyKeySet: boolean;
  member: boolean;
}): ModelKeySource | null {
  if (params.hasPersonalKey) return "personal";
  if (params.member && params.companyKeySet) return "company";
  return null;
}

export type CompanyModelGate = "ok" | "not_member" | "not_configured";

// A company slot runs only for a member, and only once the owner set a key
// that can serve it. Membership is checked first so a non-member never learns
// what is configured.
export function companyModelGate(params: {
  member: boolean;
  configured: boolean;
}): CompanyModelGate {
  if (!params.member) return "not_member";
  if (!params.configured) return "not_configured";
  return "ok";
}

// The company keys that can serve a slot: the provider's own, else
// OpenRouter.
export type CompanyProviderKeys = {
  openai: string | undefined;
  google: string | undefined;
  openrouter: string | undefined;
};

type CompanySlot = {
  provider: "openai" | "google";
  nativeModel: string;
  openrouterModel: string;
  follow: { native: RegExp; openrouter: RegExp };
};

const OPENAI_MODELS_BASE_URL = "https://api.openai.com/v1";
// Gemini's OpenAI-compatible surface lists the models with a Bearer key; the
// chat itself goes through the native @ai-sdk/google provider.
const GOOGLE_MODELS_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta/openai";
const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

// Each slot follows a line on the provider's live /models list like the house
// slots (house-model-line.ts): the anchored pattern skips dated snapshots,
// previews, :batch variants and named variants, and the pinned model is the
// floor and what it serves if the list can't be read. Pins checked against
// @ai-sdk/openai 3.0.73 / @ai-sdk/google 3.0.83's model lists, OpenRouter's
// live catalog and Google's model page on 2026-11-03.
const COMPANY_MODELS: Record<CompanyModelId, CompanySlot> = {
  "company/gpt": {
    provider: "openai",
    nativeModel: "gpt-5.5",
    openrouterModel: "openai/gpt-5.5",
    follow: {
      native: /^gpt-(\d+(?:\.\d+)*)$/,
      openrouter: /^openai\/gpt-(\d+(?:\.\d+)*)$/,
    },
  },
  "company/gpt-mini": {
    provider: "openai",
    nativeModel: "gpt-5.4-mini",
    openrouterModel: "openai/gpt-5.4-mini",
    follow: {
      native: /^gpt-(\d+(?:\.\d+)*)-mini$/,
      openrouter: /^openai\/gpt-(\d+(?:\.\d+)*)-mini$/,
    },
  },
  "company/gemini-flash": {
    provider: "google",
    nativeModel: "gemini-3.6-flash",
    openrouterModel: "google/gemini-3.6-flash",
    follow: {
      native: /^gemini-(\d+(?:\.\d+)*)-flash$/,
      openrouter: /^google\/gemini-(\d+(?:\.\d+)*)-flash$/,
    },
  },
  "company/gemini-flash-lite": {
    provider: "google",
    nativeModel: "gemini-3.5-flash-lite",
    openrouterModel: "google/gemini-3.5-flash-lite",
    follow: {
      native: /^gemini-(\d+(?:\.\d+)*)-flash-lite$/,
      openrouter: /^google\/gemini-(\d+(?:\.\d+)*)-flash-lite$/,
    },
  },
};

export function isCompanyModel(modelId: string): modelId is CompanyModelId {
  return (COMPANY_MODEL_IDS as readonly string[]).includes(modelId);
}

export type CompanyRoute = {
  // Which resolve-model provider serves the chat.
  provider: "openai" | "google" | "openrouter";
  apiKey: string;
  // Where the slot's line is listed (GET {modelsBaseURL}/models).
  modelsBaseURL: string;
  pinnedModel: string;
  line: RegExp;
};

// The company route for a slot: the provider's own key if set, else the
// shared OpenRouter key; null when neither is configured.
export function companyRoute(
  modelId: CompanyModelId,
  keys: CompanyProviderKeys,
): CompanyRoute | null {
  const slot = COMPANY_MODELS[modelId];
  const nativeKey = slot.provider === "openai" ? keys.openai : keys.google;
  if (nativeKey) {
    return {
      provider: slot.provider,
      apiKey: nativeKey,
      modelsBaseURL:
        slot.provider === "openai"
          ? OPENAI_MODELS_BASE_URL
          : GOOGLE_MODELS_BASE_URL,
      pinnedModel: slot.nativeModel,
      line: slot.follow.native,
    };
  }
  if (keys.openrouter) {
    return {
      provider: "openrouter",
      apiKey: keys.openrouter,
      modelsBaseURL: OPENROUTER_BASE_URL,
      pinnedModel: slot.openrouterModel,
      line: slot.follow.openrouter,
    };
  }
  return null;
}

// The pinned native model, for labels when no key can list the line.
export function companyPinnedModel(modelId: CompanyModelId): string {
  return COMPANY_MODELS[modelId].nativeModel;
}
