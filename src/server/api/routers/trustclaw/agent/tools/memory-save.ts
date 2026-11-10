import { zodSchema } from "ai";
import type { Tool } from "ai";
import { db } from "~/server/clients/db";
import { DEFAULT_MEMORY_BUCKET } from "../../memory-buckets";
import { storeMemory } from "./hydra-memory";
import { memorySaveSchema, type MemorySaveInput } from "./memory-save.schema";

// Canonical write for a single memory, shared by the agent's memory_save tool
// and the "save conversation to bucket" feature. Stored in HydraDB, the memory
// layer. Throws on failure - callers decide whether that's fatal.
export async function saveMemory(
  instanceId: string,
  content: string,
  bucketSlug: string,
): Promise<string> {
  return storeMemory(instanceId, content, bucketSlug);
}

export function createMemorySaveTool(
  instanceId: string,
  defaultCategory: string = DEFAULT_MEMORY_BUCKET,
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
      let bucket = category?.trim() ? category.trim() : defaultCategory;
      if (bucket !== defaultCategory) {
        const exists = await db.memoryBucket.findFirst({
          where: { instanceId, slug: bucket },
          select: { id: true },
        });
        if (!exists) bucket = defaultCategory;
      }
      try {
        const id = await saveMemory(instanceId, content, bucket);
        return { saved: true, id, content, category: bucket };
      } catch (err) {
        // Never crash the agent turn over a memory save - tell the model it
        // didn't land (and why) so it can say so instead of claiming success.
        const message = err instanceof Error ? err.message : "unknown error";
        console.error("[memory_save] failed", message);
        return { saved: false, content, category: bucket, error: message };
      }
    },
  };
}
