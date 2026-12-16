import { z } from "zod";
import { memorySourceKind } from "./getHydraGraph.schema";

export const getMemoryEntityInput = z.object({
  // The entity's label as the graph shows it.
  entity: z.string().trim().min(1).max(200),
  // Its id in the graph, which says what it is when the graph is the built-in
  // one ("bucket:sales"). HydraDB's graph goes by the label.
  node: z.string().max(600).optional(),
  // Search a shared space the caller is in, instead of their own collection.
  spaceId: z.string().min(1).max(100).optional(),
  // Search the caller's Ultra Agent findings instead, with their own HydraDB
  // key. Never together with spaceId.
  ultra: z.literal(true).optional(),
});

export type GetMemoryEntityInput = z.infer<typeof getMemoryEntityInput>;

export const entityMemoryHit = z.object({
  id: z.string().nullable(),
  content: z.string(),
  bucket: z.string(),
  updatedAt: z.string().nullable(),
  // The text names the entity, rather than only being near it in meaning.
  mentions: z.boolean(),
});

export type EntityMemoryHit = z.infer<typeof entityMemoryHit>;

export const entityDocumentHit = z.object({
  id: z.string(),
  kind: memorySourceKind,
  title: z.string(),
  snippet: z.string(),
  url: z.string().nullable(),
  updatedAt: z.string().nullable(),
  mentions: z.boolean(),
});

export type EntityDocumentHit = z.infer<typeof entityDocumentHit>;

export const getMemoryEntityOutput = z.object({
  memories: z.array(entityMemoryHit),
  documents: z.array(entityDocumentHit),
  // There is more than is returned here.
  more: z.literal(true).optional(),
});

export type GetMemoryEntityOutput = z.infer<typeof getMemoryEntityOutput>;
