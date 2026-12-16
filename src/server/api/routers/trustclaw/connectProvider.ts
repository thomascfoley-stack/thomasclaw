import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { encryptSecret } from "~/server/clients/crypto";
import { db } from "~/server/clients/db";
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
  type OtherProvider,
} from "./connectProvider.schema";
import { availableModels, listedName } from "./provider-model-names";

// What each provider starts on: the newest model of this line the key can use,
// or the named one when the provider's list can't be read.
const STARTERS: Record<
  ConnectableProvider,
  { model: string; line: RegExp }
> = {
  openai: {
    model: "gpt-5.5",
    line: /^gpt-(\d+(?:\.\d+)*)$/,
  },
  google: {
    model: "gemini-3.6-flash",
    line: /^gemini-(\d+(?:\.\d+)*)-flash$/,
  },
  moonshot: {
    model: "kimi-k3",
    line: /^kimi-k(\d+(?:\.\d+)*)$/,
  },
  deepseek: {
    model: "deepseek-v4-pro",
    line: /^deepseek-v(\d+(?:\.\d+)*)-pro$/,
  },
};

async function namedModel(
  provider: OtherProvider,
  apiKey: string,
  typed: string,
): Promise<string> {
  const available = await availableModels(provider, apiKey);
  return available.length > 0 ? listedName(provider, typed, available) : typed;
}

async function starterModel(
  provider: ConnectableProvider,
  apiKey: string,
): Promise<string> {
  const { model, line } = STARTERS[provider];
  const available = await availableModels(provider, apiKey);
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
