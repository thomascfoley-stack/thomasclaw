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
  type ConnectableProvider,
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

async function starterModel(
  provider: ConnectableProvider,
  apiKey: string,
): Promise<string> {
  const { baseURL, model, line } = STARTERS[provider];
  const available = await fetchProviderModelIds(baseURL, apiKey).catch(
    (): string[] => [],
  );
  return replaceRetired(newestInLine(model, line, available), line, available);
}

// Checks a provider key, saves it with that provider's best starting model,
// and makes it the agent's main model. A key for a provider already connected
// replaces the old one on all of that provider's models.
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
    const model = await starterModel(provider, apiKey);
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
