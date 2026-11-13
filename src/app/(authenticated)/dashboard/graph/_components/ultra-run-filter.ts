import dayjs from "~/lib/dayjs";
import type { GraphEdge, GraphNode } from "./graph-model";

// The Ultra Agent scope's own filter: one run, one session of it, and a date
// range. Dates are the date inputs' values ("YYYY-MM-DD", "" when unset),
// inclusive, read in the viewer's local time.
export interface UltraRunFilter {
  run: string | null;
  // "<run>:<worker>"; only meaningful with a run.
  session: string | null;
  from: string;
  to: string;
}

export const NO_RUN_FILTER: UltraRunFilter = {
  run: null,
  session: null,
  from: "",
  to: "",
};

type Provenance = Pick<GraphNode, "runs" | "sessions" | "firstAt" | "lastAt">;

export function runFilterCount(filter: UltraRunFilter): number {
  return (
    Number(filter.run !== null) +
    Number(filter.run !== null && filter.session !== null) +
    Number(filter.from !== "" || filter.to !== "")
  );
}

function dayStart(value: string): number | null {
  if (!value) return null;
  const day = dayjs(value);
  return day.isValid() ? day.startOf("day").valueOf() : null;
}

function dayEnd(value: string): number | null {
  if (!value) return null;
  const day = dayjs(value);
  return day.isValid() ? day.endOf("day").valueOf() : null;
}

function instant(value: string | undefined): number | null {
  if (!value) return null;
  const at = dayjs(value);
  return at.isValid() ? at.valueOf() : null;
}

// An entity or link passes when it has evidence from the chosen run (and
// session) and its evidence's date range overlaps the chosen days. With no
// date chosen, undated items pass; with one, they don't.
export function passesRunFilter(
  item: Provenance,
  filter: UltraRunFilter,
): boolean {
  if (filter.run !== null) {
    if (!item.runs?.includes(filter.run)) return false;
    if (filter.session !== null && !item.sessions?.includes(filter.session)) {
      return false;
    }
  }
  const from = dayStart(filter.from);
  const to = dayEnd(filter.to);
  if (from === null && to === null) return true;
  const first = instant(item.firstAt) ?? instant(item.lastAt);
  const last = instant(item.lastAt) ?? first;
  if (first === null || last === null) return false;
  return (to === null || first <= to) && (from === null || last >= from);
}

// The graph narrowed to the filter: the links that pass, and the entities
// that pass themselves or sit at either end of a kept link. No filter returns
// the same arrays.
export function applyRunFilter(
  nodes: GraphNode[],
  edges: GraphEdge[],
  filter: UltraRunFilter,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  if (runFilterCount(filter) === 0) return { nodes, edges };
  const keptEdges = edges.filter((edge) => passesRunFilter(edge, filter));
  const ends = new Set(keptEdges.flatMap((edge) => [edge.source, edge.target]));
  return {
    nodes: nodes.filter(
      (node) => ends.has(node.id) || passesRunFilter(node, filter),
    ),
    edges: keptEdges,
  };
}

// The session numbers of one run, read off the graph, in order.
export function sessionsOfRun(items: Provenance[], run: string): number[] {
  const prefix = `${run}:`;
  const found = new Set<number>();
  for (const item of items) {
    for (const session of item.sessions ?? []) {
      if (!session.startsWith(prefix)) continue;
      const worker = Number(session.slice(prefix.length));
      if (Number.isInteger(worker)) found.add(worker);
    }
  }
  return [...found].sort((a, b) => a - b);
}

export function sessionKey(run: string, worker: number): string {
  return `${run}:${worker}`;
}

// Entities with their link count recounted inside a filtered set of edges,
// most linked first, so rankings describe the filtered graph and not the
// whole collection.
export function withFilteredDegree<
  N extends { id: string; degree: number; weight: number },
  E extends { source: string; target: string },
>(nodes: N[], edges: E[]): { nodes: N[]; edges: E[] } {
  const degree = new Map<string, number>();
  for (const edge of edges) {
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
  }
  const recounted = nodes
    .map((node) => ({ ...node, degree: degree.get(node.id) ?? 0 }))
    .sort((a, b) => b.degree - a.degree || b.weight - a.weight);
  return { nodes: recounted, edges };
}
