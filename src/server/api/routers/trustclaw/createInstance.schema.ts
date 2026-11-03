import { z } from "zod";

// Bare first-party ids, e.g. "claude-opus-5-5" / "claude-haiku-4-5-20251001".
export const CLAUDE_MODEL_ID_PATTERN = /^claude-[a-z0-9-]+$/;

// A bare Claude id. The list isn't hardcoded - it comes live from Anthropic's
// Models API (getClaudeModels), and the server checks the id against that
// catalog before saving it.
export const claudeModelIdSchema = z
  .string()
  .trim()
  .max(100)
  .regex(CLAUDE_MODEL_ID_PATTERN, "Not a Claude model id");

// Owner-funded house models selectable during onboarding (no user key needed).
// Keep in sync with HOUSE_MODELS in agent/resolve-model.ts and the
// descriptions in getHouseModels.ts.
export const HOUSE_MODEL_IDS = [
  "house/kimi-k3",
  "house/kimi-k2",
  "house/kimi-k2.7-highspeed",
  "house/kimi-k2.6",
  "house/kimi-k2.5",
  "house/deepseek",
  "house/deepseek-pro",
] as const;

export const houseModelSchema = z.enum(HOUSE_MODEL_IDS);

// Company-funded slots, for company members only (agent/company-models.ts).
// Like the house slots, each id is a stable routing key that follows a
// provider's model line.
export const COMPANY_MODEL_IDS = [
  "company/gpt",
  "company/gpt-mini",
  "company/gemini-flash",
  "company/gemini-flash-lite",
] as const;

export type CompanyModelId = (typeof COMPANY_MODEL_IDS)[number];

export const companyModelSchema = z.enum(COMPANY_MODEL_IDS);

// What the onboarding model step may select: a Claude preset (own or company
// key), a free house model, or a company model.
export const onboardingModelSchema = z.union([
  claudeModelIdSchema,
  houseModelSchema,
  companyModelSchema,
]);

// Looser id for user-added gateway-style models, e.g. "openai/gpt-4o".
export const customModelIdSchema = z
  .string()
  .trim()
  .max(100)
  .regex(
    /^[a-z0-9-]+\/[\w.:/-]+$/i,
    "Use provider/model, e.g. deepseek/deepseek-chat",
  );

// What may be saved as the selected model: a Claude preset or a custom id.
export const selectableModelSchema = z.union([
  claudeModelIdSchema,
  customModelIdSchema,
]);

export const createInstanceInput = z.object({
  anthropicModel: onboardingModelSchema.default("house/kimi-k3"),
});

export type CreateInstanceInput = z.infer<typeof createInstanceInput>;
