import { zodSchema } from "ai";
import type { Tool } from "ai";
import { findBucketSlug } from "../../bucket-service";
import { DEFAULT_MEMORY_BUCKET } from "../../memory-buckets";
import { failureReason, MEMORY_UNREACHABLE } from "./failure";
import { storeMemory } from "./hydra-memory";
import { memorySaveSchema, type MemorySaveInput } from "./memory-save.schema";

// Canonical write for a single memory, shared by the agent's memory_save tool
// and the "save conversation to bucket" feature. Throws on failure - callers
// decide whether that's fatal.
export async function saveMemory(
  instanceId: string,
  content: string,
  bucketSlug: string,
  conversationId?: string,
): Promise<string> {
  return storeMemory(instanceId, content, bucketSlug, { conversationId });
}

export function createMemorySaveTool(
  instanceId: string,
  defaultCategory: string = DEFAULT_MEMORY_BUCKET,
  conversationId?: string,
): Tool<
  MemorySaveInput,
  {
    saved: boolean;
    id?: string;
    content: string;
    category: string;
    error?: string;
  }
> {
  return {
    description: "Save an important fact or observation for future reference",
    inputSchema: zodSchema(memorySaveSchema),
    execute: async ({ content, category }) => {
      // Keep memories in a real bucket - the LLM's category choice may not
      // correspond to an existing one; fall back to the default if so.
      let bucket = defaultCategory;
      if (!content.trim()) {
        const error = "There was nothing to save.";
        return { saved: false, content, category: bucket, error };
      }
      try {
        bucket = (await findBucketSlug(instanceId, category)) ?? bucket;
        const id = await saveMemory(
          instanceId,
          content,
          bucket,
          conversationId,
        );
        return { saved: true, id, content, category: bucket };
      } catch (err) {
        // Never crash the agent turn over a memory save - tell the model it
        // didn't land (and why) so it can say so instead of claiming success.
        const message = err instanceof Error ? err.message : "unknown error";
        console.error("[memory_save] failed", message);
        return {
          saved: false,
          content,
          category: bucket,
          error: failureReason(err, MEMORY_UNREACHABLE),
        };
      }
    },
  };
}
