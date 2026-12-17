import type { ProviderMetadata } from "ai";
import { z } from "zod";
import { createCatalogCache } from "~/server/clients/catalog-cache";

// What a model can do, told from its id.

const openrouterModelSchema = z.object({
  data: z.object({
    architecture: z.object({ input_modalities: z.array(z.string()) }),
  }),
});

const openrouterInputs = createCatalogCache({
  name: "openrouter-inputs",
  schema: z.array(z.string()),
  ttlSeconds: 60 * 60,
  failureTtlSeconds: 5 * 60,
});

async function fetchOpenrouterInputs(model: string): Promise<string[]> {
  const res = await fetch(
    `https://openrouter.ai/api/v1/models/${encodeURI(model)}/endpoints`,
    { signal: AbortSignal.timeout(4000) },
  );
  if (!res.ok) throw new Error(`${model} returned ${res.status}`);
  return openrouterModelSchema.parse(await res.json()).data.architecture
    .input_modalities;
}

// Whether the model can look at a picture. False only when that is known;
// otherwise the provider decides. Never throws.
export async function acceptsImages(modelId: string): Promise<boolean> {
  const slash = modelId.indexOf("/");
  const provider = modelId.slice(0, slash).toLowerCase();
  const model = modelId.slice(slash + 1);
  // Of DeepSeek's models only Flash does.
  if (provider === "deepseek") return model.includes("flash");
  if (provider !== "openrouter") return true;
  const { value } = await openrouterInputs(
    model,
    () => fetchOpenrouterInputs(model),
    ["image"],
  );
  return value.includes("image");
}

// Call settings for a short job. Kimi (K3 on) thinks as hard as it can unless
// told otherwise, which can outlast the request or leave no room to answer. The
// judges (resolveJudgeModel) know it as "kimi-k3" and "moonshotai/kimi-k3".
export function lightThinking(modelId: string): {
  providerOptions?: { openai: { reasoningEffort: string } };
} {
  return /^(moonshot(ai)?\/)?kimi-k[3-9]/.test(modelId)
    ? { providerOptions: { openai: { reasoningEffort: "low" } } }
    : {};
}

// Call settings for reading positions off a picture while somebody waits: as
// little thinking as a model can be asked for without turning the request down.
export function quickLook(modelId: string): {
  providerOptions?: ProviderMetadata;
} {
  const slash = modelId.indexOf("/");
  const provider =
    slash < 0 ? "anthropic" : modelId.slice(0, slash).toLowerCase();
  const model = modelId.slice(slash + 1);
  // The company's slots serve the newest GPT 5 or Gemini 3: each provider only
  // reads its own setting.
  if (provider === "company") {
    return {
      providerOptions: {
        openai: { reasoningEffort: "low" },
        google: { thinkingConfig: { thinkingLevel: "low" } },
      },
    };
  }
  if (provider === "anthropic") {
    return /fable|mythos|opus-(5|4-[678])|sonnet-(5|4-6)|haiku-5/.test(model)
      ? { providerOptions: { anthropic: { effort: "low" } } }
      : {};
  }
  if (provider === "google") {
    if (model.startsWith("gemini-2.5-flash")) {
      return {
        providerOptions: { google: { thinkingConfig: { thinkingBudget: 0 } } },
      };
    }
    return /^gemini-([3-9]|\d\d)/.test(model)
      ? {
          providerOptions: {
            google: { thinkingConfig: { thinkingLevel: "low" } },
          },
        }
      : {};
  }
  // Chat and pro models don't take it.
  return /^(openai\/)?(gpt-([5-9]|\d\d)|o\d)(?!.*-(chat|pro))/.test(model)
    ? { providerOptions: { openai: { reasoningEffort: "low" } } }
    : lightThinking(model);
}
