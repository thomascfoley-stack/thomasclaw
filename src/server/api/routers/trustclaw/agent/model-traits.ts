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
