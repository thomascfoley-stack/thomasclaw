import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { encryptSecret } from "~/server/clients/crypto";
import { db } from "~/server/clients/db";
import { fetchProviderModelIds } from "~/server/clients/provider-models";
import { recordActivity } from "./activity-memory";
import { validateProviderKey } from "./addCustomModel";
import {
  houseModelLabel,
  newestInLine,
  replaceRetired,
} from "./agent/house-model-line";
import {
  connectProviderInput,
  providerCompany,
  type ConnectableProvider,
  type OtherProvider,
} from "./connectProvider.schema";

// What each provider starts on: the newest model of this line the key can use,
// or the named one when the provider's list can't be read.
const STARTERS: Record<
  ConnectableProvider,
  { baseURL: string; model: string; line: RegExp }
> = {
  openai: {
    baseURL: "https://api.openai.com/v1",
    model: "gpt-5.5",
    line: /^gpt-(\d+(?:\.\d+)*)$/,
  },
  google: {
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-3.6-flash",
    line: /^gemini-(\d+(?:\.\d+)*)-flash$/,
  },
  moonshot: {
    baseURL: "https://api.moonshot.ai/v1",
    model: "kimi-k3",
    line: /^kimi-k(\d+(?:\.\d+)*)$/,
  },
  deepseek: {
    baseURL: "https://api.deepseek.com/v1",
    model: "deepseek-v4-pro",
    line: /^deepseek-v(\d+(?:\.\d+)*)-pro$/,
  },
};

const OTHER_BASE_URLS: Record<OtherProvider, string> = {
  openrouter: "https://openrouter.ai/api/v1",
  xai: "https://api.x.ai/v1",
  groq: "https://api.groq.com/openai/v1",
  together: "https://api.together.xyz/v1",
  fireworks: "https://api.fireworks.ai/inference/v1",
};

// Empty when the list can't be read.
function availableModels(baseURL: string, apiKey: string): Promise<string[]> {
  return fetchProviderModelIds(baseURL, apiKey).catch((): string[] => []);
}

// The model as its provider lists it. Also takes the "openrouter/..." form the
// custom model settings use. A typo fails here, not at the first chat message.
async function namedModel(
  provider: OtherProvider,
  apiKey: string,
  typed: string,
): Promise<string> {
  const available = await availableModels(OTHER_BASE_URLS[provider], apiKey);
  const bare = typed.startsWith(`${provider}/`)
    ? typed.slice(provider.length + 1)
    : typed;
  const listed = [typed, bare].find((id) => available.includes(id));
  if (listed) return listed;
  if (available.length === 0) return typed;
  throw new TRPCError({
    code: "BAD_REQUEST",
    message: `${providerCompany(provider)} has no model called "${typed}". Copy the name from its model list.`,
  });
}

async function starterModel(
  provider: ConnectableProvider,
  apiKey: string,
): Promise<string> {
  const { baseURL, model, line } = STARTERS[provider];
  const available = await availableModels(baseURL, apiKey);
  return replaceRetired(newestInLine(model, line, available), line, available);
}

// Checks a provider key, saves it with that provider's best starting model (or
// the model the user named), and makes it the agent's main model. A key for a
// provider already connected replaces the old one on all of that provider's
// models.
export const connectProvider = protectedProcedure
  .input(connectProviderInput)
  .mutation(async ({ ctx, input }) => {
    const { provider, apiKey } = input;
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }

    await validateProviderKey(provider, apiKey);
    const model =
      "model" in input
        ? await namedModel(input.provider, apiKey, input.model)
        : await starterModel(input.provider, apiKey);
    const modelId = `${provider}/${model}`;
    const label = houseModelLabel(model);
    const providerApiKey = encryptSecret(apiKey);

    const instanceId = instance.id;
    await db.$transaction([
      db.customModel.upsert({
        where: { instanceId_modelId: { instanceId, modelId } },
        create: { instanceId, modelId, label, provider, providerApiKey },
        update: { providerApiKey },
      }),
      db.customModel.updateMany({
        where: { instanceId, provider },
        data: { providerApiKey },
      }),
      db.composioClawInstance.update({
        where: { id: instanceId },
        data: { anthropicModel: modelId },
      }),
    ]);
    recordActivity(instanceId, {
      kind: "model",
      title: `Connected ${label} and made it the main model`,
    });
    return { modelId, label };
  });
