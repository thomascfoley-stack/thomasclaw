import { zodSchema } from "ai";
import type { Tool } from "ai";
import { HydraError } from "~/server/clients/hydradb";
import { recordActivity } from "../../activity-memory";
import { DEFAULT_MEMORY_BUCKET } from "../../memory-buckets";
import { removeMemory } from "./hydra-memory";
import {
  memoryDeleteSchema,
  type MemoryDeleteInput,
} from "./memory-delete.schema";

export function createMemoryDeleteTool(instanceId: string): Tool<
  MemoryDeleteInput,
  {
    deleted: boolean;
    id: string;
    content: string;
    category: string;
    error?: string;
  }
> {
  return {
    description:
      "Forget one memory by its id (from memory_search). Only when the user asks.",
    inputSchema: zodSchema(memoryDeleteSchema),
    execute: async ({ id, content, category }) => {
      const base = {
        id,
        content,
        category: category?.trim() ? category.trim() : DEFAULT_MEMORY_BUCKET,
      };
      try {
        await removeMemory(instanceId, id);
        recordActivity(instanceId, {
          kind: "memory",
          title: "Deleted a memory",
        });
        return { deleted: true, ...base };
      } catch (err) {
        const message =
          err instanceof HydraError && err.status === 409
            ? "That memory is still being saved. Try again in a moment."
            : err instanceof Error
              ? err.message
              : "unknown error";
        console.error("[memory_delete] failed", message);
        return { deleted: false, ...base, error: message };
      }
    },
  };
}
