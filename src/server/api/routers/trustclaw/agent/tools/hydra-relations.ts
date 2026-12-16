import { zodSchema } from "ai";
import type { Tool } from "ai";
import {
  hydraCollectionFor,
  hydraRelations,
  type HydraRelation,
} from "~/server/clients/hydradb";
import { failureReason, MEMORY_UNREACHABLE } from "./failure";
import {
  hydraRelationsSchema,
  type HydraRelationsInput,
} from "./hydra-relations.schema";

// Graph traversal: entity -> predicate -> entity triplets, with the evidence
// context HydraDB extracted them from. Read-only.
export function createHydraRelationsTool(instanceId: string): Tool<
  HydraRelationsInput,
  {
    found: boolean;
    relations: HydraRelation[];
    truncated: boolean;
    error?: string;
  }
> {
  return {
    description:
      "Traverse the user's knowledge graph. Returns entity relationships as subject / predicate / object triplets with supporting context. Pass a sourceId from hydra_search to see what a specific document connects to, or omit it to browse the whole graph.",
    inputSchema: zodSchema(hydraRelationsSchema),
    execute: async ({ sourceId, type, limit }) => {
      try {
        const { relations, truncated } = await hydraRelations({
          sourceId,
          type,
          limit: limit ?? 50,
          collection: hydraCollectionFor(instanceId),
        });
        return { found: relations.length > 0, relations, truncated };
      } catch (err) {
        const message = err instanceof Error ? err.message : "unknown error";
        console.error(
          `[hydra_relations] instance=${instanceId} failed:`,
          message,
        );
        return {
          found: false,
          relations: [],
          truncated: false,
          error: failureReason(err, MEMORY_UNREACHABLE),
        };
      }
    },
  };
}
