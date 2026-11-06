import type { HydraRelation } from "~/server/clients/hydradb";
import type {
  SpaceGraphEdge,
  SpaceGraphNode,
} from "~/server/api/routers/office/spaces/getGraph.schema";

// The rendered subgraph is capped well below what HydraDB can return: the
// client lays it out with an O(n^2) force simulation, and past ~60 entities
// the picture stops being readable long before it stops being fast.
const MAX_NODES = 60;

// Collapse triplets into an undirected-ish graph: one node per entity
// label, one edge per distinct (subject, predicate, object), keeping the
// most-connected entities.
export function reduceRelationsToGraph(relations: HydraRelation[]): {
  nodes: SpaceGraphNode[];
  edges: SpaceGraphEdge[];
  totalEntities: number;
  totalRelations: number;
} {
  const degree = new Map<string, number>();
  const seen = new Set<string>();
  const edges: SpaceGraphEdge[] = [];

  for (const r of relations) {
    const source = r.subject.trim();
    const target = r.object.trim();
    // Self-relations carry no shape and would render as a dot on itself.
    if (!source || !target || source === target) continue;

    const key = `${source}\u0000${r.predicate}\u0000${target}`;
    if (seen.has(key)) continue;
    seen.add(key);

    edges.push({
      source,
      target,
      predicate: r.predicate,
      confidence: r.confidence,
    });
    degree.set(source, (degree.get(source) ?? 0) + 1);
    degree.set(target, (degree.get(target) ?? 0) + 1);
  }

  const ranked = [...degree.entries()]
    .map(([label, d]) => ({ id: label, label, degree: d }))
    // Alphabetical tiebreak keeps the rendered set stable between refetches
    // when several entities share a degree.
    .sort((a, b) => b.degree - a.degree || a.label.localeCompare(b.label));

  const nodes = ranked.slice(0, MAX_NODES);
  const kept = new Set(nodes.map((n) => n.id));
  return {
    nodes,
    edges: edges.filter((e) => kept.has(e.source) && kept.has(e.target)),
    totalEntities: ranked.length,
    totalRelations: edges.length,
  };
}
