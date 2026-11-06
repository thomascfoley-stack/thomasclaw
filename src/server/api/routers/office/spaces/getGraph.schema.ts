import { z } from "zod";

export const getGraphInput = z.object({
  spaceId: z.string().min(1),
  // How many relation triplets to pull from HydraDB before reducing to the
  // displayed subgraph. Higher = a truer degree ranking, more latency.
  limit: z.number().min(1).max(1000).default(200),
});

export type GetGraphInput = z.infer<typeof getGraphInput>;

export const spaceGraphNode = z.object({
  id: z.string(),
  label: z.string(),
  // Number of relations touching this entity - drives node size and ranking.
  degree: z.number(),
});

export type SpaceGraphNode = z.infer<typeof spaceGraphNode>;

export const spaceGraphEdge = z.object({
  source: z.string(),
  target: z.string(),
  predicate: z.string(),
  confidence: z.number().optional(),
});

export type SpaceGraphEdge = z.infer<typeof spaceGraphEdge>;

export const getGraphOutput = z.object({
  // "disabled": the deploy has no HydraDB configured at all.
  // "error": configured but the call failed - the message says how.
  // "ok": HydraDB answered (possibly with an empty graph).
  status: z.enum(["ok", "disabled", "error"]),
  message: z.string().optional(),
  nodes: z.array(spaceGraphNode),
  edges: z.array(spaceGraphEdge),
  // Entities/relations HydraDB holds beyond what's rendered here.
  totalEntities: z.number(),
  totalRelations: z.number(),
  // HydraDB itself capped the relation list.
  truncated: z.boolean(),
});

export type GetGraphOutput = z.infer<typeof getGraphOutput>;
