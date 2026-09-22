import { zodSchema } from "ai";
import type { Tool } from "ai";
import {
  hydraCollectionFor,
  hydraIngestMemories,
} from "~/server/clients/hydradb";
import {
  hydraRememberSchema,
  type HydraRememberInput,
} from "./hydra-remember.schema";

// Write path into the HydraDB context layer. Mirrors memory_save's contract:
// the model must only claim something was remembered when saved > 0.
export function createHydraRememberTool(
  instanceId: string,
): Tool<HydraRememberInput, { saved: number; failed: number; error?: string }> {
  return {
    description:
      "Store one or more memories in the HydraDB context layer so they become searchable and linked in its knowledge graph. Use for durable facts the user wants kept in HydraDB specifically. Only claim a memory was stored if saved > 0.",
    inputSchema: zodSchema(hydraRememberSchema),
    execute: async ({ memories }) => {
      try {
        const { saved, errors } = await hydraIngestMemories({
          texts: memories,
          collection: hydraCollectionFor(instanceId),
        });
        const failed = memories.length - saved;
        return {
          saved,
          failed,
          ...(errors.length ? { error: errors.join("; ") } : {}),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "unknown error";
        console.error(
          `[hydra_remember] instance=${instanceId} failed:`,
          message,
        );
        return { saved: 0, failed: memories.length, error: message };
      }
    },
  };
}
