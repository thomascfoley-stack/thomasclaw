import { describe, expect, it } from "vitest";
import {
  indexGraph,
  relationPhrases,
  searchEntities,
  visibleSubgraph,
  type GraphEdge,
  type GraphNode,
} from "./graph-model";
import type { MemorySourceKind } from "~/server/api/routers/trustclaw/getHydraGraph.schema";

function node(
  id: string,
  label: string,
  weight: number,
  type = "person",
  kinds: MemorySourceKind[] = ["memory"],
): GraphNode {
  return {
    id,
    label,
    type,
    degree: 1,
    weight,
    sources: kinds.map((kind) => ({ kind, count: 1 })),
    lastSeen: null,
  };
}

function edge(
  source: string,
  target: string,
  weight = 1,
  kinds: MemorySourceKind[] = ["memory"],
): GraphEdge {
  return {
    id: `${source}-${target}`,
    source,
    target,
    weight,
    predicates: [{ label: "works with", from: source, count: weight }],
    sources: kinds,
    snippet: null,
    confidence: null,
    lastSeen: null,
  };
}

const nodes = [
  node("n0", "Ada Lovelace", 9, "person", ["mail", "slack"]),
  node("n1", "HydraDB", 7, "organization", ["mail"]),
  node("n2", "Neon", 5, "organization", ["slack"]),
  node("n3", "Bob", 3),
  node("n4", "Lonely", 2),
  node("n5", "Leaf", 1),
];
const edges = [
  edge("n0", "n1", 4, ["mail"]),
  edge("n0", "n2", 3, ["slack"]),
  edge("n1", "n3", 2),
  edge("n3", "n5", 1),
];
const index = indexGraph(nodes, edges);
const all = { types: null, sources: null, limit: null };

describe("visibleSubgraph", () => {
  it("draws the strongest entities and drops the unlinked", () => {
    const view = visibleSubgraph(nodes, index, { ...all, limit: 3 }, new Set());
    expect([...view.nodeIds].sort()).toEqual(["n0", "n1", "n2"]);
    expect(view.edges.map((e) => e.id).sort()).toEqual(["n0-n1", "n0-n2"]);
  });

  it("expands a pinned entity's neighbours past the limit", () => {
    const view = visibleSubgraph(
      nodes,
      index,
      { ...all, limit: 2 },
      new Set(["n3"]),
    );
    expect([...view.nodeIds].sort()).toEqual(["n0", "n1", "n3", "n5"]);
  });

  it("filters by type and by source", () => {
    const people = visibleSubgraph(
      nodes,
      index,
      { ...all, types: new Set(["person"]) },
      new Set(),
    );
    expect([...people.nodeIds].sort()).toEqual(["n3", "n5"]);
    const slack = visibleSubgraph(
      nodes,
      index,
      { ...all, sources: new Set<MemorySourceKind>(["slack"]) },
      new Set(),
    );
    expect([...slack.nodeIds].sort()).toEqual(["n0", "n2"]);
  });
});

describe("searchEntities", () => {
  it("puts prefix and word matches before inner ones", () => {
    expect(searchEntities(nodes, "lo").map((n) => n.label)).toEqual([
      "Lonely",
      "Ada Lovelace",
    ]);
    expect(searchEntities(nodes, "  ")).toEqual([]);
  });
});

describe("relationPhrases", () => {
  it("reads a relation from either side", () => {
    expect(relationPhrases(edges[0]!, "n0")[0]).toMatchObject({
      incoming: false,
    });
    expect(relationPhrases(edges[0]!, "n1")[0]).toMatchObject({
      incoming: true,
    });
  });
});
