import type { RouterOutputs } from "~/clients/trpc";
import type { MemorySourceKind } from "~/server/api/routers/trustclaw/getHydraGraph.schema";

type Graph = RouterOutputs["trustclaw"]["getHydraGraph"];
export type GraphNode = Graph["nodes"][number];
export type GraphEdge = Graph["edges"][number];

export interface GraphIndex {
  byId: Map<string, GraphNode>;
  edgesOf: Map<string, GraphEdge[]>;
  maxWeight: number;
}

export interface GraphFilters {
  // null = every type / source.
  types: ReadonlySet<string> | null;
  sources: ReadonlySet<MemorySourceKind> | null;
  // How many of the strongest entities to draw; null = all of them.
  limit: number | null;
}

// Nodes arrive strongest first; edges per node are kept strongest first too.
export function indexGraph(nodes: GraphNode[], edges: GraphEdge[]): GraphIndex {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edgesOf = new Map<string, GraphEdge[]>();
  for (const edge of edges) {
    for (const id of [edge.source, edge.target]) {
      const list = edgesOf.get(id);
      if (list) list.push(edge);
      else edgesOf.set(id, [edge]);
    }
  }
  for (const list of edgesOf.values()) list.sort((a, b) => b.weight - a.weight);
  return {
    byId,
    edgesOf,
    maxWeight: Math.max(1, ...nodes.map((n) => n.weight)),
  };
}

// Whether a node of the built-in graph is a memory or a file itself, and not
// something that links them.
export function isItem(node: GraphNode): boolean {
  return node.id.startsWith("memory:") || node.id.startsWith("document:");
}

export function otherEnd(edge: GraphEdge, id: string): string {
  return edge.source === id ? edge.target : edge.source;
}

function passesSources(
  kinds: MemorySourceKind[],
  wanted: ReadonlySet<MemorySourceKind> | null,
): boolean {
  return !wanted || kinds.some((k) => wanted.has(k));
}

function nodePasses(node: GraphNode, filters: GraphFilters): boolean {
  if (filters.types && !filters.types.has(node.type)) return false;
  return passesSources(
    node.sources.map((s) => s.kind),
    filters.sources,
  );
}

// What to draw: the strongest `limit` entities that pass the filters, plus
// every pinned entity (selected or searched for) and its neighbours, and the
// edges among them. Entities left with no edge are dropped unless pinned, so
// the default view has no floating dots.
export function visibleSubgraph(
  nodes: GraphNode[],
  index: GraphIndex,
  filters: GraphFilters,
  pinned: ReadonlySet<string>,
): { nodeIds: Set<string>; edges: GraphEdge[] } {
  const passing = nodes.filter((n) => nodePasses(n, filters));
  const chosen = new Set(
    (filters.limit === null ? passing : passing.slice(0, filters.limit)).map(
      (n) => n.id,
    ),
  );
  const passingIds = new Set(passing.map((n) => n.id));

  for (const id of pinned) {
    if (!index.byId.has(id)) continue;
    chosen.add(id);
    for (const edge of index.edgesOf.get(id) ?? []) {
      const other = otherEnd(edge, id);
      if (
        passingIds.has(other) &&
        passesSources(edge.sources, filters.sources)
      ) {
        chosen.add(other);
      }
    }
  }

  const edges: GraphEdge[] = [];
  const linked = new Set<string>();
  const seen = new Set<string>();
  for (const id of chosen) {
    for (const edge of index.edgesOf.get(id) ?? []) {
      if (seen.has(edge.id)) continue;
      seen.add(edge.id);
      if (!chosen.has(edge.source) || !chosen.has(edge.target)) continue;
      if (!passesSources(edge.sources, filters.sources)) continue;
      edges.push(edge);
      linked.add(edge.source);
      linked.add(edge.target);
    }
  }

  const nodeIds = new Set(
    [...chosen].filter((id) => linked.has(id) || pinned.has(id)),
  );
  return { nodeIds, edges };
}

// Entities whose label contains the query: prefix matches first, then by
// strength. Searches every entity, drawn or not.
export function searchEntities(
  nodes: GraphNode[],
  query: string,
  limit = 8,
): GraphNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: Array<{ node: GraphNode; rank: number; order: number }> = [];
  nodes.forEach((node, order) => {
    const label = node.label.toLowerCase();
    const at = label.indexOf(q);
    if (at === -1) return;
    const rank = at === 0 ? 0 : label.includes(` ${q}`) ? 1 : 2;
    hits.push({ node, rank, order });
  });
  return hits
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .slice(0, limit)
    .map((h) => h.node);
}

// The sentence a relation reads as from `id`'s side: "works at", or
// "← manages" when the other entity is the subject.
export function relationPhrases(
  edge: GraphEdge,
  id: string,
): Array<{ text: string; incoming: boolean; count: number }> {
  return edge.predicates.map((p) => ({
    text: p.label,
    incoming: p.from !== id,
    count: p.count,
  }));
}

// 12345 -> "12,345", the same on server and client (no locale).
export function formatCount(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
