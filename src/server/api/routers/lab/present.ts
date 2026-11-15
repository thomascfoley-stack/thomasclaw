import type { HydraDetailedResult } from "~/server/clients/hydradb";
import type { LabRun } from "~/server/lab/run";

const PASSAGE_CHARS = 700;

// What the room gets of one side's results: each passage clipped, and
// whether the other side returned it too.
function side(result: HydraDetailedResult, other: HydraDetailedResult) {
  const otherIds = new Set(other.hits.map((h) => h.chunkId));
  return {
    passages: result.hits.map((hit) => ({
      id: hit.chunkId,
      title: hit.title ?? null,
      sourceType: hit.sourceType ?? null,
      text:
        hit.content.length > PASSAGE_CHARS
          ? `${hit.content.slice(0, PASSAGE_CHARS - 1)}…`
          : hit.content,
      shared: otherIds.has(hit.chunkId),
    })),
    paths: result.paths,
    entities: result.entities,
    latencyMs: result.latencyMs,
  };
}

export function presentRun(run: LabRun) {
  return {
    metrics: run.metrics,
    graph: side(run.graph, run.vector),
    vector: side(run.vector, run.graph),
  };
}
