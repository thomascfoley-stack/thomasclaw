import { zodSchema } from "ai";
import type { Tool } from "ai";
import {
  hydraCollectionFor,
  hydraQuery,
  type HydraSearchHit,
} from "~/server/clients/hydradb";
import {
  hydraSearchSchema,
  type HydraSearchInput,
} from "./hydra-search.schema";

// Hybrid (semantic + BM25) retrieval over the HydraDB context layer, with the
// graph slice HydraDB attaches to the result. Read-only. A failure never
// crashes the turn - the model gets found:false plus a short reason.
export function createHydraSearchTool(
  instanceId: string,
): Tool<
  HydraSearchInput,
  { found: boolean; results: HydraSearchHit[]; error?: string }
> {
  return {
    description:
      "Search the HydraDB context layer (ingested knowledge and saved memories) with hybrid semantic + keyword retrieval. Returns ranked text chunks with their source titles and relevance scores.",
    inputSchema: zodSchema(hydraSearchSchema),
    execute: async ({ query, type, maxResults }) => {
      try {
        const { hits } = await hydraQuery({
          query,
          type: type ?? "all",
          maxResults: maxResults ?? 8,
          collection: hydraCollectionFor(instanceId),
        });
        return { found: hits.length > 0, results: hits };
      } catch (err) {
        const message = err instanceof Error ? err.message : "unknown error";
        console.error(`[hydra_search] instance=${instanceId} failed:`, message);
        return { found: false, results: [], error: message };
      }
    },
  };
}
