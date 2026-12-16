import { z } from "zod";
import { createCatalogCache } from "~/server/clients/catalog-cache";

// Model ids an OpenAI-compatible provider currently serves (GET
// {baseURL}/models). Lets each company slot, and a newly connected provider,
// start on its newest release without a deploy (agent/house-model-line.ts).

const models = z.array(z.object({ id: z.string() }));

// Together answers with the bare list, the others with { data: [...] }.
const modelListSchema = z.union([
  models,
  z.object({ data: models }).transform((list) => list.data),
]);

const catalogCache = createCatalogCache({
  name: "provider-models",
  schema: z.array(z.string()),
  ttlSeconds: 60 * 60,
  failureTtlSeconds: 5 * 60,
});

// What one key can use right now. Throws when the list can't be read.
export async function fetchProviderModelIds(
  baseURL: string,
  apiKey: string,
): Promise<string[]> {
  const res = await fetch(`${baseURL}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`${baseURL}/models returned ${res.status}`);
  // Gemini's OpenAI-compatible list may name models "models/<id>"; the
  // other providers never use that prefix.
  return modelListSchema
    .parse(await res.json())
    .map((m) => m.id.replace(/^models\//, ""));
}

// Cached per provider for an hour. Never throws: an empty list on failure,
// which leaves every slot on its pinned model.
export async function listProviderModelIds(
  baseURL: string,
  apiKey: string,
): Promise<string[]> {
  const { value } = await catalogCache(
    baseURL,
    () => fetchProviderModelIds(baseURL, apiKey),
    [],
  );
  return value;
}
