import { z } from "zod";

export const getHydraGraphInput = z.object({
  // Relation groups to pull from each HydraDB corpus (memory, knowledge)
  // before reducing to the explorer's graph. HydraDB returns newest first.
  limit: z.number().int().min(100).max(10000).default(4000),
  // A shared space to draw instead of the caller's own graph. The server
  // checks membership on every call and takes the collection from it.
  spaceId: z.string().min(1).max(100).optional(),
  // The caller's Ultra Agent findings instead: their own HydraDB key, one
  // fixed collection. Never together with spaceId.
  ultra: z.literal(true).optional(),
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

// Which Ultra Agent runs and sessions an entity or link came from, and when.
// Present only in the ultra scope; the dates are left out when no evidence
// carried a timestamp.
const ultraProvenance = {
  // Distinct run ids.
  runs: z.array(z.string()).optional(),
  // Distinct sessions, as "<run>:<worker>".
  sessions: z.array(z.string()).optional(),
  // Earliest and latest evidence timestamp (ISO).
  firstAt: z.string().optional(),
  lastAt: z.string().optional(),
};

export const ultraGraphRun = z.object({
  id: z.string(),
  // From the run's bookkeeping record; null when it has none.
  topic: z.string().nullable(),
  status: z.string().nullable(),
  startedAt: z.string().nullable(),
  // From the evidence itself.
  firstAt: z.string().nullable(),
  lastAt: z.string().nullable(),
  sessions: z.number(),
  // Related pairs with evidence from this run, before the explorer's caps.
  relations: z.number(),
});

export type UltraGraphRun = z.infer<typeof ultraGraphRun>;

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
  ...ultraProvenance,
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
  ...ultraProvenance,
});

export type MemoryGraphEdge = z.infer<typeof memoryGraphEdge>;

export const getHydraGraphOutput = z.object({
  // "disabled": a shared space's graph, which only HydraDB can draw, on a site
  // without it.
  // "error": configured but the call failed - the message says how.
  // "ok": HydraDB answered (possibly with an empty graph).
  // "no_key": the ultra scope, and the caller has saved no HydraDB key (or no
  // database) of their own.
  status: z.enum(["ok", "disabled", "error", "no_key"]),
  message: z.string().optional(),
  // Drawn from the app's own database (memory-graph-built-in.ts): the nodes are
  // what is saved and the words it shares, not entities.
  builtIn: z.literal(true).optional(),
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
  // There is more than this: HydraDB capped its list, or (built in) only the
  // newest are drawn.
  truncated: z.boolean(),
  // The ultra scope only: the runs the evidence came from, newest first.
  runs: z.array(ultraGraphRun).optional(),
});

export type GetHydraGraphOutput = z.infer<typeof getHydraGraphOutput>;
