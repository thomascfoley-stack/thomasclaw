import { zodSchema } from "ai";
import type { Tool } from "ai";
import { DEFAULT_MEMORY_BUCKET } from "../../memory-buckets";
import { migrateLegacyMemories, searchMemories } from "./hydra-memory";
import {
  memorySearchSchema,
  type MemorySearchInput,
} from "./memory-search.schema";

export function createMemorySearchTool(
  instanceId: string,
  activeBucket: string = DEFAULT_MEMORY_BUCKET,
): Tool<
  MemorySearchInput,
  {
    found: boolean;
    memories: Array<{ content: string; category: string; relevance?: number }>;
    error?: string;
  }
> {
  return {
    description: "Search your memory for relevant past information",
    inputSchema: zodSchema(memorySearchSchema),
    execute: async ({ query, maxResults, category }) => {
      try {
        // A specific category restricts to that bucket; otherwise scope to the
        // active bucket plus the shared `general` bucket.
        const results = await searchMemories({
          instanceId,
          query,
          buckets: category?.trim()
            ? [category.trim()]
            : [activeBucket, DEFAULT_MEMORY_BUCKET],
          limit: maxResults ?? 5,
        });
        return {
          found: results.length > 0,
          memories: results.map((r) => ({
            content: r.content,
            category: r.bucket,
            relevance: r.relevance,
          })),
        };
      } catch (err) {
        // A lookup failing shouldn't crash the turn - but say it failed, so
        // "memory is down" isn't mistaken for "nothing remembered".
        const message = err instanceof Error ? err.message : "unknown error";
        console.error("[memory_search] failed", message);
        return { found: false, memories: [], error: message };
      }
    },
  };
}

// The most relevant memories in an always-inject bucket (e.g. curated product
// knowledge), injected every turn regardless of the similarity threshold.
export async function getBucketMemories(
  instanceId: string,
  bucket: string,
  query: string,
  limit = 25,
): Promise<string[]> {
  try {
    const results = await searchMemories({
      instanceId,
      // An attachment-only turn has no text - rank by the bucket itself.
      query: query.trim() || bucket,
      buckets: [bucket],
      limit,
      mode: "fast",
    });
    return results.map((r) => r.content);
  } catch (err) {
    console.error(
      `[memory] bucket recall failed for ${bucket}:`,
      err instanceof Error ? err.message : err,
    );
    return [];
  }
}

// Per-turn recall from the active bucket plus General. Never throws: a chat
// turn must still answer when HydraDB is unreachable (Settings -> Memory shows
// the failure instead).
export async function searchMemoriesForContext(
  instanceId: string,
  query: string,
  activeBucket: string = DEFAULT_MEMORY_BUCKET,
  maxResults = 5,
): Promise<string[]> {
  // First turn after the switch copies any old Neon memories across. Its
  // failure is logged and retried later - it must not cost this turn recall.
  // Small budget: a large history copies over several turns, never stalling one.
  await migrateLegacyMemories(instanceId, 3_000).catch((err: Error) => {
    console.error(
      `[memory] legacy migration failed for ${instanceId}:`,
      err.message,
    );
  });
  try {
    const results = await searchMemories({
      instanceId,
      query,
      buckets: [activeBucket, DEFAULT_MEMORY_BUCKET],
      limit: maxResults,
      mode: "fast",
      // Auto-injected every turn, so keep only hits close to the best one.
      relativeFloor: 0.5,
    });
    return results.map((r) => r.content);
  } catch (err) {
    console.error(
      `[memory] recall failed for instance ${instanceId}:`,
      err instanceof Error ? err.message : err,
    );
    return [];
  }
}
