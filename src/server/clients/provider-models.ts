import { z } from "zod";
import { createCatalogCache } from "~/server/clients/catalog-cache";

// Model ids an OpenAI-compatible provider currently serves (GET
// {baseURL}/models), listed with the owner's key. Lets each house and company
// slot move to its provider's newest release without a deploy
// (agent/house-model-line.ts).

const modelListSchema = z.object({
  data: z.array(z.object({ id: z.string() })),
});

const catalogCache = createCatalogCache({
  name: "provider-models",
  schema: z.array(z.string()),
  ttlSeconds: 60 * 60,
  failureTtlSeconds: 5 * 60,
});

// Cached per provider for an hour. Never throws: an empty list on failure,
// which leaves every slot on its pinned model.
export async function listProviderModelIds(
  baseURL: string,
  apiKey: string,
): Promise<string[]> {
  const { value } = await catalogCache(baseURL, async () => {
    const res = await fetch(`${baseURL}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`${baseURL}/models returned ${res.status}`);
    // Gemini's OpenAI-compatible list may name models "models/<id>"; the
    // other providers never use that prefix.
    return modelListSchema
      .parse(await res.json())
      .data.map((m) => m.id.replace(/^models\//, ""));
  }, []);
  return value;
}
