import { describe, expect, it } from "vitest";
import type { HydraRelationDetail } from "~/server/clients/hydradb";
import type { MemorySourceKind } from "./getHydraGraph.schema";
import {
  buildMemoryGraph,
  entityType,
  predicateLabel,
  shortenSnippet,
  type GraphEvidence,
} from "./memory-graph-build";

function ev(
  subject: string,
  object: string,
  extra: Partial<HydraRelationDetail> = {},
  kind: MemorySourceKind = "memory",
): GraphEvidence {
  return {
    relation: { subject, object, predicate: "works_with", ...extra },
    kind,
  };
}

describe("buildMemoryGraph", () => {
  it("folds case and spacing into one entity and keeps the common label", () => {
    const g = buildMemoryGraph([
      ev("Ada Lovelace", "HydraDB"),
      ev("ada  lovelace", "Neon"),
      ev("Ada Lovelace", "Vercel"),
    ]);
    const ada = g.nodes.filter((n) => n.label.toLowerCase().includes("ada"));
    expect(ada).toHaveLength(1);
    expect(ada[0]!.label).toBe("Ada Lovelace");
    expect(ada[0]!.degree).toBe(3);
    expect(ada[0]!.weight).toBe(3);
  });

  it("merges both directions of a pair into one weighted edge", () => {
    const g = buildMemoryGraph([
      ev("A", "B", { predicate: "manages" }),
      ev("B", "A", { predicate: "reports_to" }),
      ev("A", "B", { predicate: "manages" }),
    ]);
    expect(g.edges).toHaveLength(1);
    const edge = g.edges[0]!;
    expect(edge.weight).toBe(3);
    const a = g.nodes.find((n) => n.label === "A")!;
    expect(edge.predicates[0]).toEqual({
      label: "manages",
      from: a.id,
      count: 2,
    });
    expect(edge.predicates.map((p) => p.label)).toContain("reports to");
  });

  it("drops self relations, unnamed entities and document links", () => {
    const g = buildMemoryGraph([
      ev("A", "a"),
      ev("?", "B"),
      ev("A", "Doc 1", { objectType: "SOURCE" }),
      ev("A", "C", { predicate: "present_in", synthesized: true }),
      ev("A", "D"),
    ]);
    expect(g.nodes.map((n) => n.label).sort()).toEqual(["A", "D"]);
    expect(g.totals.evidence).toBe(1);
  });

  it("ranks by evidence and caps nodes and edges without orphaning", () => {
    const evidence = [
      ...Array.from({ length: 5 }, () => ev("Hub", "Spoke 1")),
      ...Array.from({ length: 4 }, () => ev("Hub", "Spoke 2")),
      ev("Spoke 3", "Leaf"),
    ];
    const g = buildMemoryGraph(evidence, { maxNodes: 3, maxEdges: 1 });
    expect(g.nodes.map((n) => n.label)).toEqual(["Hub", "Spoke 1", "Spoke 2"]);
    expect(g.nodes[0]!.id).toBe("hub");
    // Spoke 2 lost its edge to the cap and got it back.
    expect(g.edges).toHaveLength(2);
    expect(g.totals.entities).toBe(5);
  });

  it("counts sources per node and lists types and sources", () => {
    const g = buildMemoryGraph([
      ev(
        "Ada",
        "HydraDB",
        { subjectType: "PERSON", objectType: "organization" },
        "mail",
      ),
      ev("Ada", "HydraDB", {}, "slack"),
      ev("Ada", "Bob", { objectType: "person" }, "mail"),
    ]);
    const ada = g.nodes.find((n) => n.label === "Ada")!;
    expect(ada.type).toBe("person");
    expect(ada.sources).toEqual([
      { kind: "mail", count: 2 },
      { kind: "slack", count: 1 },
    ]);
    expect(g.types).toEqual([
      { type: "person", count: 2 },
      { type: "organization", count: 1 },
    ]);
    expect(g.sources.find((s) => s.kind === "slack")?.count).toBe(2);
    expect(g.edges.find((e) => e.weight === 2)?.sources).toEqual([
      "mail",
      "slack",
    ]);
  });

  it("keeps the most confident evidence as the snippet and the latest time", () => {
    const g = buildMemoryGraph([
      ev("A", "B", {
        context: "weak",
        confidence: 0.4,
        timestamp: "2026-11-01T10:00:00Z",
      }),
      ev("A", "B", {
        context: "strong",
        confidence: 0.9,
        timestamp: "2026-10-01T10:00:00Z",
      }),
    ]);
    expect(g.edges[0]!.snippet).toBe("strong");
    expect(g.edges[0]!.confidence).toBe(0.9);
    expect(g.edges[0]!.lastSeen).toBe("2026-11-01T10:00:00.000Z");
    expect(g.nodes[0]!.lastSeen).toBe("2026-11-01T10:00:00.000Z");
  });
});

describe("labels", () => {
  it("reads predicates and types as words", () => {
    expect(predicateLabel("WORKS_AT")).toBe("works at");
    expect(predicateLabel("  ")).toBe("related to");
    expect(entityType("Organization")).toBe("organization");
    expect(entityType(undefined)).toBe("other");
  });

  it("shortens long snippets on a word", () => {
    const text = "word ".repeat(80);
    const short = shortenSnippet(text, 40);
    expect(short.length).toBeLessThanOrEqual(40);
    expect(short.endsWith("…")).toBe(true);
    expect(shortenSnippet("  a \n b ")).toBe("a b");
  });
});
