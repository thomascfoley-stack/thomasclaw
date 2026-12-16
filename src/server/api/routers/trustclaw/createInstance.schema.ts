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
  .regex(
    CLAUDE_MODEL_ID_PATTERN,
    "That model isn't available. Refresh the page and pick another.",
  );

// What a new agent is set to before anyone picks a model. Like every model it
// only answers once the user has added their own key.
export const DEFAULT_MODEL = "claude-sonnet-5-5";

// Company-funded slots, for company members only (agent/company-models.ts).
// Each id is a stable routing key that follows a provider's model line.
export const COMPANY_MODEL_IDS = [
  "company/gpt",
  "company/gpt-mini",
  "company/gemini-flash",
  "company/gemini-flash-lite",
] as const;

export type CompanyModelId = (typeof COMPANY_MODEL_IDS)[number];

export const companyModelSchema = z.enum(COMPANY_MODEL_IDS);

// What a new agent may start on: a Claude preset (own or company key) or a
// company model. Other providers are added with their key (connectProvider).
export const onboardingModelSchema = z.union([
  claudeModelIdSchema,
  companyModelSchema,
]);

// Looser id for user-added gateway-style models, e.g. "openai/gpt-5.5".
// OpenRouter's names for a newest model start with "~".
export const customModelIdSchema = z
  .string()
  .trim()
  .max(100)
  .regex(
    /^[a-z0-9-]+\/[\w.:/~-]+$/i,
    "Use provider/model, e.g. deepseek/deepseek-v4-pro",
  );

// What may be saved as the selected model: a Claude preset or a custom id.
export const selectableModelSchema = z.union([
  claudeModelIdSchema,
  customModelIdSchema,
]);

// A setup page loaded before the free models were removed still asks for one.
const retiredHouseModelSchema = z
  .string()
  .startsWith("house/")
  .transform(() => DEFAULT_MODEL);

export const createInstanceInput = z.object({
  anthropicModel: z
    .union([onboardingModelSchema, retiredHouseModelSchema])
    .default(DEFAULT_MODEL),
  // The browser's timezone. Checked where it is saved, and left out when the
  // server doesn't know it: that must not stop the agent from being made.
  timezone: z.string().max(100).optional(),
});

export type CreateInstanceInput = z.infer<typeof createInstanceInput>;
