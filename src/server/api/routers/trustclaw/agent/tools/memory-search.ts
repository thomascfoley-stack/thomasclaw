import { zodSchema } from "ai";
import type { Tool } from "ai";
import moment from "moment-timezone";
import { findBucketSlug } from "../../bucket-service";
import { DEFAULT_MEMORY_BUCKET } from "../../memory-buckets";
import { failureReason, MEMORY_UNREACHABLE } from "./failure";
import { migrateLegacyMemories, searchMemories } from "./hydra-memory";
import {
  memorySearchSchema,
  type MemorySearchInput,
} from "./memory-search.schema";

export function createMemorySearchTool(
  instanceId: string,
  activeBucket: string = DEFAULT_MEMORY_BUCKET,
  timezone = "UTC",
): Tool<
  MemorySearchInput,
  {
    found: boolean;
    memories: Array<{
      id?: string;
      content: string;
      category: string;
      relevance?: number;
      savedAt?: string;
    }>;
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
        const bucket = await findBucketSlug(instanceId, category);
        const results = await searchMemories({
          instanceId,
          query,
          buckets: bucket ? [bucket] : [activeBucket, DEFAULT_MEMORY_BUCKET],
          limit: maxResults ?? 5,
        });
        return {
          found: results.length > 0,
          memories: results.map((r) => ({
            ...(r.id ? { id: r.id } : {}),
            content: r.content,
            category: r.bucket,
            relevance: r.relevance,
            ...(r.at
              ? { savedAt: moment.tz(r.at, timezone).format("YYYY-MM-DD") }
              : {}),
          })),
        };
      } catch (err) {
        // A lookup failing shouldn't crash the turn - but say it failed, so
        // "memory is down" isn't mistaken for "nothing remembered".
        const message = err instanceof Error ? err.message : "unknown error";
        console.error("[memory_search] failed", message);
        return {
          found: false,
          memories: [],
          error: failureReason(err, MEMORY_UNREACHABLE),
        };
      }
    },
  };
}

// The two below recall from site-wide HydraDB; see turn-recall.ts.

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

export interface TurnRecall {
  memories: string[];
  // HydraDB didn't answer, even on a retry. The run is told, so it searches
  // memory itself instead of answering as if nothing was remembered.
  failed: boolean;
}

// A failure faster than this is a blip worth one retry; a slower one is a
// timeout, and retrying would double the wait before the turn starts.
const QUICK_FAILURE_MS = 2_000;

// Per-turn recall from the active bucket plus General. Never throws: a chat
// turn must still answer when HydraDB is unreachable (Settings -> Memory shows
// the failure instead).
export async function searchMemoriesForContext(
  instanceId: string,
  query: string,
  activeBucket: string = DEFAULT_MEMORY_BUCKET,
  maxResults = 5,
): Promise<TurnRecall> {
  // First turn after the switch copies any old Neon memories across. Its
  // failure is logged and retried later - it must not cost this turn recall.
  // Small budget: a large history copies over several turns, never stalling one.
  await migrateLegacyMemories(instanceId, 3_000).catch((err: Error) => {
    console.error(
      `[memory] legacy migration failed for ${instanceId}:`,
      err.message,
    );
  });
  const recall = () =>
    searchMemories({
      instanceId,
      query,
      buckets: [activeBucket, DEFAULT_MEMORY_BUCKET],
      limit: maxResults,
      mode: "fast",
      // Auto-injected every turn, so keep only hits close to the best one.
      relativeFloor: 0.5,
    });
  const startedAt = Date.now();
  try {
    const results = await recall().catch((err: Error) => {
      if (Date.now() - startedAt > QUICK_FAILURE_MS) throw err;
      return recall();
    });
    return { memories: results.map((r) => r.content), failed: false };
  } catch (err) {
    console.error(
      `[memory] recall failed for instance ${instanceId}:`,
      err instanceof Error ? err.message : err,
    );
    return { memories: [], failed: true };
  }
}
