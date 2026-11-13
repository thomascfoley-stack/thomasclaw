import { z } from "zod";

export const getHydraGraphInput = z.object({
  // Relation groups to pull from each HydraDB corpus (memory, knowledge)
  // before reducing to the explorer's graph. HydraDB returns newest first.
  limit: z.number().int().min(100).max(10000).default(4000),
  // A shared space to draw instead of the caller's own graph. The server
  // checks membership on every call and takes the collection from it.
  spaceId: z.string().min(1).max(100).optional(),
});

export type GetHydraGraphInput = z.infer<typeof getHydraGraphInput>;

// Where evidence came from. "knowledge" is ingested content whose origin the
// id doesn't tell.
export const memorySourceKind = z.enum([
  "memory",
  "chat",
  "mail",
  "calendar",
  "slack",
  "meeting",
  "crm",
  "file",
  "activity",
  "office",
  "knowledge",
]);

export type MemorySourceKind = z.infer<typeof memorySourceKind>;

const sourceCount = z.object({ kind: memorySourceKind, count: z.number() });

export const memoryGraphNode = z.object({
  id: z.string(),
  label: z.string(),
  // HydraDB's entity kind, lowercased ("person", "organization", ...), or
  // "other" when it gave none.
  type: z.string(),
  // Distinct entities this one is related to.
  degree: z.number(),
  // Pieces of evidence touching it - drives ranking and node size.
  weight: z.number(),
  sources: z.array(sourceCount),
  lastSeen: z.string().nullable(),
});

export type MemoryGraphNode = z.infer<typeof memoryGraphNode>;

export const memoryGraphPredicate = z.object({
  label: z.string(),
  // The node the relation reads from ("<from> <label> <other>").
  from: z.string(),
  count: z.number(),
});

export const memoryGraphEdge = z.object({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  weight: z.number(),
  predicates: z.array(memoryGraphPredicate),
  sources: z.array(memorySourceKind),
  // The best verbatim passage HydraDB kept as evidence, shortened.
  snippet: z.string().nullable(),
  confidence: z.number().nullable(),
  lastSeen: z.string().nullable(),
});

export type MemoryGraphEdge = z.infer<typeof memoryGraphEdge>;

export const getHydraGraphOutput = z.object({
  // "disabled": the deploy has no HydraDB configured at all.
  // "error": configured but the call failed - the message says how.
  // "ok": HydraDB answered (possibly with an empty graph).
  status: z.enum(["ok", "disabled", "error"]),
  message: z.string().optional(),
  nodes: z.array(memoryGraphNode),
  edges: z.array(memoryGraphEdge),
  // Everything HydraDB returned, before the explorer's caps.
  totals: z.object({
    entities: z.number(),
    relations: z.number(),
    evidence: z.number(),
  }),
  types: z.array(z.object({ type: z.string(), count: z.number() })),
  sources: z.array(sourceCount),
  // HydraDB itself capped the relation list.
  truncated: z.boolean(),
});

export type GetHydraGraphOutput = z.infer<typeof getHydraGraphOutput>;
