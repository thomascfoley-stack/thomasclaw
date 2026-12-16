import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  hydraCollectionFor,
  hydraQuery,
  isHydraConfigured,
} from "~/server/clients/hydradb";
import { listInstanceBuckets } from "~/server/api/routers/trustclaw/bucket-service";
import {
  effectiveBucket,
  searchMemories,
} from "~/server/api/routers/trustclaw/agent/tools/hydra-memory";
import type { McpPrincipal } from "../principal";
import { resolveBucket, unknownBucketMessage } from "./buckets";
import {
  searchMemoriesShape,
  type SearchMemoriesInput,
} from "./search-memories.schema";
import { HIT_TEXT_MAX, clip, errorResult, jsonResult } from "./tool-result";

type MemoryHit = {
  id: string | undefined;
  bucket: string;
  text: string;
  relevance: number | undefined;
};

async function findMemories(
  instanceId: string,
  input: SearchMemoriesInput,
): Promise<MemoryHit[] | string> {
  const limit = input.limit ?? 8;
  const buckets = await listInstanceBuckets(instanceId);
  const wanted = input.bucket?.trim();
  const bucket = wanted ? resolveBucket(wanted, buckets) : null;
  if (wanted && !bucket) return unknownBucketMessage(wanted, buckets);
  if (bucket || !isHydraConfigured()) {
    const hits = await searchMemories({
      instanceId,
      query: input.query,
      buckets: bucket ? [bucket.slug] : buckets.map((b) => b.slug),
      limit,
    });
    return hits.map((h) => ({
      id: h.id,
      bucket: h.bucket,
      text: clip(h.content, HIT_TEXT_MAX),
      relevance: h.relevance,
    }));
  }
  // Every bucket: one unfiltered query over the memory corpus.
  const known = new Set(buckets.map((b) => b.slug));
  const { hits } = await hydraQuery({
    query: input.query,
    type: "memory",
    collection: hydraCollectionFor(instanceId),
    maxResults: limit,
  });
  return hits.map((h) => ({
    id: h.sourceId,
    bucket: effectiveBucket(h.bucket, known),
    text: clip(h.content, HIT_TEXT_MAX),
    relevance: h.relevance,
  }));
}

export function registerSearchMemoriesTool(
  server: McpServer,
  principal: McpPrincipal,
): void {
  server.registerTool(
    "search_memories",
    {
      title: "Search memories",
      description:
        "Search the user's saved Claw memories (distilled facts, preferences and decisions). Returns the closest memories with their bucket.",
      inputSchema: searchMemoriesShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input) => {
      try {
        const found = await findMemories(principal.instanceId, input);
        if (typeof found === "string") return errorResult(found);
        return jsonResult({ found: found.length, memories: found });
      } catch (error) {
        return errorResult(
          `Memory search failed: ${error instanceof Error ? error.message : "unknown error"}`,
        );
      }
    },
  );
}
