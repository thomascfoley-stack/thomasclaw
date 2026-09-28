import { describe, it, expect } from "vitest";
import { layoutGraph } from "./memory-graph.layout";

const OPTS = { width: 800, height: 460, padding: 44, iterations: 60 };

describe("layoutGraph", () => {
  it("returns nothing for an empty graph", () => {
    expect(layoutGraph([], [], OPTS).size).toBe(0);
  });

  it("centres a lone node", () => {
    const positions = layoutGraph([{ id: "a", degree: 0 }], [], OPTS);
    expect(positions.get("a")).toEqual({ x: 400, y: 230 });
  });

  it("keeps every node inside the padded canvas", () => {
    const nodes = Array.from({ length: 30 }, (_, i) => ({
      id: `n${i}`,
      degree: 1,
    }));
    const edges = nodes.slice(1).map((n, i) => ({
      source: `n${i}`,
      target: n.id,
    }));

    for (const point of layoutGraph(nodes, edges, OPTS).values()) {
      expect(point.x).toBeGreaterThanOrEqual(OPTS.padding);
      expect(point.x).toBeLessThanOrEqual(OPTS.width - OPTS.padding);
      expect(point.y).toBeGreaterThanOrEqual(OPTS.padding);
      expect(point.y).toBeLessThanOrEqual(OPTS.height - OPTS.padding);
      expect(Number.isFinite(point.x)).toBe(true);
      expect(Number.isFinite(point.y)).toBe(true);
    }
  });

  it("is deterministic, so server and client render identically", () => {
    const nodes = [
      { id: "a", degree: 2 },
      { id: "b", degree: 1 },
      { id: "c", degree: 1 },
    ];
    const edges = [
      { source: "a", target: "b" },
      { source: "a", target: "c" },
    ];

    expect(layoutGraph(nodes, edges, OPTS)).toEqual(
      layoutGraph(nodes, edges, OPTS),
    );
  });

  it("ignores edges pointing at unknown nodes", () => {
    const nodes = [
      { id: "a", degree: 1 },
      { id: "b", degree: 1 },
    ];
    const positions = layoutGraph(
      nodes,
      [{ source: "a", target: "ghost" }],
      OPTS,
    );
    expect(positions.size).toBe(2);
    expect(Number.isFinite(positions.get("a")!.x)).toBe(true);
  });

  it("separates nodes that would otherwise coincide", () => {
    const nodes = [
      { id: "a", degree: 1 },
      { id: "b", degree: 1 },
    ];
    const positions = layoutGraph(nodes, [{ source: "a", target: "b" }], OPTS);
    const a = positions.get("a")!;
    const b = positions.get("b")!;
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(1);
  });
});
