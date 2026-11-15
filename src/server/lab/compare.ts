import type { HydraDetailedResult } from "~/server/clients/hydradb";

// What one query run both ways comes down to: how the two sets of passages
// differ, and what the graph added on top. Pure, so the numbers the room
// shows are the numbers this file says.
export interface ComparisonMetrics {
  graphPassages: number;
  vectorPassages: number;
  // Passages both returned, and those only one of them did.
  shared: number;
  onlyGraph: number;
  onlyVector: number;
  // Both put the same passage first.
  topSame: boolean;
  paths: number;
  maxHops: number;
  relations: number;
  entities: number;
  extraPassages: number;
  graphMs: number;
  vectorMs: number;
}

export function compareResults(
  graph: HydraDetailedResult,
  vector: HydraDetailedResult,
): ComparisonMetrics {
  const graphIds = new Set(graph.hits.map((h) => h.chunkId));
  const vectorIds = new Set(vector.hits.map((h) => h.chunkId));
  const shared = [...graphIds].filter((id) => vectorIds.has(id)).length;
  return {
    graphPassages: graphIds.size,
    vectorPassages: vectorIds.size,
    shared,
    onlyGraph: graphIds.size - shared,
    onlyVector: vectorIds.size - shared,
    topSame:
      graph.hits.length > 0 &&
      graph.hits[0]?.chunkId === vector.hits[0]?.chunkId,
    paths: graph.paths.length,
    maxHops: Math.max(0, ...graph.paths.map((path) => path.length)),
    relations: graph.relationCount,
    entities: graph.entities.length,
    extraPassages: graph.extraPassages,
    graphMs: graph.latencyMs,
    vectorMs: vector.latencyMs,
  };
}

// The honest one-word outcome of a comparison, from the passages alone.
// "graph_more": the graph returned passages vector search missed and lost
// none. "vector_more": the reverse. "different": each has some the other
// lacks. "same": the same passages; the graph still adds its paths.
export type ComparisonOutcome =
  | "graph_more"
  | "vector_more"
  | "different"
  | "same";

export function outcomeOf(metrics: {
  onlyGraph: number;
  onlyVector: number;
}): ComparisonOutcome {
  if (metrics.onlyGraph > 0 && metrics.onlyVector > 0) return "different";
  if (metrics.onlyGraph > 0) return "graph_more";
  if (metrics.onlyVector > 0) return "vector_more";
  return "same";
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
}
