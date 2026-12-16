import { z } from "zod";

// The providers one key is enough for: connectProvider picks the model. Claude
// isn't here, it has its own key and model list (setAnthropicApiKey,
// getClaudeModels).
export const CONNECTABLE_PROVIDERS = [
  {
    id: "openai",
    name: "OpenAI",
    company: "OpenAI",
    keysUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    company: "DeepSeek",
    keysUrl: "https://platform.deepseek.com/api_keys",
  },
  {
    id: "moonshot",
    name: "Kimi",
    company: "Moonshot",
    keysUrl: "https://platform.moonshot.ai/console/api-keys",
  },
  {
    id: "google",
    name: "Gemini",
    company: "Google",
    keysUrl: "https://aistudio.google.com/apikey",
  },
] as const;

// "Other" in setup: services that sell many models, so the user names one.
export const OTHER_PROVIDERS = [
  {
    id: "openrouter",
    name: "OpenRouter",
    company: "OpenRouter",
    keysUrl: "https://openrouter.ai/settings/keys",
    modelsUrl: "https://openrouter.ai/models",
  },
  {
    id: "xai",
    name: "Grok (xAI)",
    company: "xAI",
    keysUrl: "https://console.x.ai",
    modelsUrl: "https://docs.x.ai/docs/models",
  },
  {
    id: "groq",
    name: "Groq",
    company: "Groq",
    keysUrl: "https://console.groq.com/keys",
    modelsUrl: "https://console.groq.com/docs/models",
  },
  {
    id: "together",
    name: "Together",
    company: "Together",
    keysUrl: "https://api.together.ai/settings/api-keys",
    modelsUrl: "https://docs.together.ai/docs/serverless-models",
  },
  {
    id: "fireworks",
    name: "Fireworks",
    company: "Fireworks",
    keysUrl: "https://app.fireworks.ai/settings/users/api-keys",
    modelsUrl: "https://fireworks.ai/models",
  },
] as const;

export type ConnectableProvider = (typeof CONNECTABLE_PROVIDERS)[number]["id"];
export type OtherProvider = (typeof OTHER_PROVIDERS)[number]["id"];

// The company behind a provider id, for messages.
export function providerCompany(provider: string): string {
  if (provider === "anthropic") return "Anthropic";
  return (
    [...CONNECTABLE_PROVIDERS, ...OTHER_PROVIDERS].find(
      (p) => p.id === provider,
    )?.company ?? provider
  );
}

// The shortest key any of these providers hands out is longer than this.
export const MIN_PROVIDER_KEY_LENGTH = 20;

const apiKey = z
  .string()
  .trim()
  .min(MIN_PROVIDER_KEY_LENGTH, "That key looks too short. Copy all of it.")
  .max(512, "That key looks too long.");

export const connectProviderInput = z.discriminatedUnion("provider", [
  z.object({
    provider: z.enum(["openai", "deepseek", "moonshot", "google"]),
    apiKey,
  }),
  z.object({
    provider: z.enum(["openrouter", "xai", "groq", "together", "fireworks"]),
    apiKey,
    model: z
      .string()
      .trim()
      .max(80, "That model name looks too long.")
      .regex(
        /^[\w.:/~-]+$/,
        "That doesn't look like a model name. Copy it from the provider's model list.",
      ),
  }),
]);
