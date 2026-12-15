import { z } from "zod";

// The providers one key is enough for: connectProvider picks the model. Claude
// isn't here, it has its own key and model list (setAnthropicApiKey,
// getClaudeModels); anything else goes in as a custom model.
export const CONNECTABLE_PROVIDERS = [
  {
    id: "openai",
    name: "ChatGPT",
    company: "OpenAI",
    keysUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "google",
    name: "Gemini",
    company: "Google",
    keysUrl: "https://aistudio.google.com/apikey",
  },
  {
    id: "moonshot",
    name: "Kimi",
    company: "Moonshot",
    keysUrl: "https://platform.moonshot.ai/console/api-keys",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    company: "DeepSeek",
    keysUrl: "https://platform.deepseek.com/api_keys",
  },
] as const;

export type ConnectableProvider = (typeof CONNECTABLE_PROVIDERS)[number]["id"];

export const connectProviderInput = z.object({
  provider: z.enum(["openai", "google", "moonshot", "deepseek"]),
  apiKey: z.string().trim().min(20).max(512),
});
