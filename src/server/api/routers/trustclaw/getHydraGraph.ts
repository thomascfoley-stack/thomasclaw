import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  hydraCollectionFor,
  hydraRelations,
  isHydraConfigured,
  type HydraRelation,
} from "~/server/clients/hydradb";
import {
  getHydraGraphInput,
  type GetHydraGraphOutput,
  type HydraGraphEdge,
  type HydraGraphNode,
} from "./getHydraGraph.schema";

// The rendered subgraph is capped well below what HydraDB can return: the
// client lays it out with an O(n^2) force simulation, and past ~60 entities
// the picture stops being readable long before it stops being fast.
const MAX_NODES = 60;

const EMPTY = {
  nodes: [] as HydraGraphNode[],
  edges: [] as HydraGraphEdge[],
  totalEntities: 0,
  totalRelations: 0,
  truncated: false,
};

// Unlike the agent-facing hydra helpers (which swallow every failure so a
// HydraDB outage can't break a chat turn), this one REPORTS failure. The whole
// point of the panel is to show whether the context layer is actually working.
export const getHydraGraph = protectedProcedure
  .input(getHydraGraphInput)
  .query(async ({ ctx, input }): Promise<GetHydraGraphOutput> => {
    if (!isHydraConfigured()) {
      return { status: "disabled", ...EMPTY };
    }

    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      return { status: "ok", ...EMPTY };
    }

    // Memories and ingested knowledge share the instance's collection but are
    // separate corpora in HydraDB - draw both as one graph. Either call
    // failing is reported: a half-drawn graph would hide a broken layer.
    let relations;
    let truncated: boolean;
    try {
      const collection = hydraCollectionFor(instance.id);
      const [memory, knowledge] = await Promise.all([
        hydraRelations({ collection, type: "memory", limit: input.limit }),
        hydraRelations({ collection, type: "knowledge", limit: input.limit }),
      ]);
      relations = [...memory.relations, ...knowledge.relations];
      truncated = memory.truncated || knowledge.truncated;
    } catch (err) {
      return {
        status: "error",
        message:
          err instanceof Error
            ? err.message
            : "HydraDB did not answer. Check the API key and database name.",
        ...EMPTY,
      };
    }

    return { status: "ok", ...reduceRelationsToGraph(relations), truncated };
  });

// Collapse triplets into an undirected-ish graph: one node per entity
// label, one edge per distinct (subject, predicate, object), keeping the
// most-connected entities. Shared with the space graph.
export function reduceRelationsToGraph(relations: HydraRelation[]): {
  nodes: HydraGraphNode[];
  edges: HydraGraphEdge[];
  totalEntities: number;
  totalRelations: number;
} {
  const degree = new Map<string, number>();
  const seen = new Set<string>();
  const edges: HydraGraphEdge[] = [];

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
