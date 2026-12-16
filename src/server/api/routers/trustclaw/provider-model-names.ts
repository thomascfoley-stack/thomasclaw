import { TRPCError } from "@trpc/server";
import { getClaudeCatalog } from "~/server/clients/anthropic-models";
import { fetchProviderModelIds } from "~/server/clients/provider-models";
import { closestNames, isUnlistedName } from "./agent/model-name-match";
import {
  providerCompany,
  type ConnectableProvider,
  type OtherProvider,
} from "./connectProvider.schema";

const BASE_URLS: Record<string, string> = {
  openai: "https://api.openai.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta/openai",
  moonshot: "https://api.moonshot.ai/v1",
  deepseek: "https://api.deepseek.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  xai: "https://api.x.ai/v1",
  groq: "https://api.groq.com/openai/v1",
  together: "https://api.together.xyz/v1",
  fireworks: "https://api.fireworks.ai/inference/v1",
} satisfies Record<ConnectableProvider | OtherProvider, string>;

// The models this key can use. Empty when the list can't be read.
export async function availableModels(
  provider: string,
  apiKey: string,
): Promise<string[]> {
  if (provider === "anthropic") {
    const { models, live } = await getClaudeCatalog(apiKey);
    return live ? models.map((model) => model.id) : [];
  }
  const baseURL = BASE_URLS[provider];
  if (!baseURL) return [];
  return fetchProviderModelIds(baseURL, apiKey).catch((): string[] => []);
}

// The model under the name its provider lists, for one typed by hand with or
// without the provider in front ("openrouter/..."). A typo fails here, not at
// the first chat message, with a code of its own so that the custom model form
// can offer to add the name anyway.
export function listedName(
  provider: string,
  typed: string,
  available: readonly string[],
): string {
  const prefix = typed.startsWith(`${provider}/`) ? `${provider}/` : "";
  const bare = typed.slice(prefix.length);
  // As typed first: OpenRouter's own models carry its name.
  const names = [typed, bare];
  const found =
    names.find((name) => available.includes(name)) ??
    names.find((name) => isUnlistedName(provider, name, available));
  if (found) return found;

  // Written the way this one was typed, so that it can be copied.
  const close = closestNames(bare, available).map((name) => prefix + name);
  const last = close.pop();
  const hint = last
    ? `Did you mean ${close.length > 0 ? `${close.join(", ")} or ` : ""}${last}?`
    : "Copy the name from its model list.";
  throw new TRPCError({
    code: "UNPROCESSABLE_CONTENT",
    message: `${providerCompany(provider)} has no model called "${bare}". ${hint}`,
  });
}
