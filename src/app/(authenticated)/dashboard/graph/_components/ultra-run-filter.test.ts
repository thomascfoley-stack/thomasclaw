import { describe, expect, it } from "vitest";
import type { GraphEdge, GraphNode } from "./graph-model";
import {
  applyRunFilter,
  NO_RUN_FILTER,
  passesRunFilter,
  runFilterCount,
  sessionsOfRun,
  type UltraRunFilter,
  withFilteredDegree,
} from "./ultra-run-filter";

// Local-time instants, since the date filter reads days in the viewer's zone.
function local(day: number, hour = 12, minute = 0): string {
  return new Date(2026, 10, day, hour, minute).toISOString();
}

interface Provenance {
  runs?: string[];
  sessions?: string[];
  firstAt?: string;
  lastAt?: string;
}

function node(id: string, provenance: Provenance = {}): GraphNode {
  return {
    id,
    label: id,
    type: "organization",
    degree: 1,
    weight: 1,
    sources: [{ kind: "knowledge", count: 1 }],
    lastSeen: null,
    ...provenance,
  };
}

function edge(
  source: string,
  target: string,
  provenance: Provenance = {},
): GraphEdge {
  return {
    id: `${source}-${target}`,
    source,
    target,
    weight: 1,
    predicates: [{ label: "competes with", from: source, count: 1 }],
    sources: ["knowledge"],
    snippet: null,
    confidence: null,
    lastSeen: null,
    ...provenance,
  };
}

const A = { runs: ["run-a"], sessions: ["run-a:0", "run-a:1"] };
const B = { runs: ["run-b"], sessions: ["run-b:0"] };

// "shared" is found by both runs; "undated" has no timestamps at all.
const nodes = [
  node("shared", {
    runs: ["run-a", "run-b"],
    sessions: ["run-a:0", "run-a:1", "run-b:0"],
    firstAt: local(3),
    lastAt: local(9),
  }),
  node("a-only", { ...A, firstAt: local(3), lastAt: local(4) }),
  node("a-one", {
    runs: ["run-a"],
    sessions: ["run-a:1"],
    firstAt: local(4),
    lastAt: local(4),
  }),
  node("b-only", { ...B, firstAt: local(9), lastAt: local(9) }),
  node("undated", { ...B }),
];
const edges = [
  edge("shared", "a-only", {
    runs: ["run-a"],
    sessions: ["run-a:0"],
    firstAt: local(3),
    lastAt: local(3),
  }),
  edge("shared", "a-one", {
    runs: ["run-a"],
    sessions: ["run-a:1"],
    firstAt: local(4),
    lastAt: local(4),
  }),
  edge("shared", "b-only", { ...B, firstAt: local(9), lastAt: local(9) }),
  edge("b-only", "undated", { ...B }),
];

const filter = (patch: Partial<UltraRunFilter>): UltraRunFilter => ({
  ...NO_RUN_FILTER,
  ...patch,
});
const ids = (items: Array<{ id: string }>) => items.map((i) => i.id).sort();

describe("applyRunFilter", () => {
  it("keeps everything, as the same arrays, with no filter", () => {
    const out = applyRunFilter(nodes, edges, NO_RUN_FILTER);
    expect(out.nodes).toBe(nodes);
    expect(out.edges).toBe(edges);
    expect(runFilterCount(NO_RUN_FILTER)).toBe(0);
  });

  it("narrows to one run", () => {
    const out = applyRunFilter(nodes, edges, filter({ run: "run-a" }));
    expect(ids(out.edges)).toEqual(["shared-a-one", "shared-a-only"]);
    expect(ids(out.nodes)).toEqual(["a-one", "a-only", "shared"]);
  });

  it("shows an entity two runs share under each of them", () => {
    const a = applyRunFilter(nodes, edges, filter({ run: "run-a" }));
    const b = applyRunFilter(nodes, edges, filter({ run: "run-b" }));
    expect(ids(a.nodes)).toContain("shared");
    expect(ids(b.nodes)).toContain("shared");
    expect(ids(b.nodes)).toEqual(["b-only", "shared", "undated"]);
    expect(ids(b.edges)).toEqual(["b-only-undated", "shared-b-only"]);
  });

  it("narrows to one session of a run", () => {
    const out = applyRunFilter(
      nodes,
      edges,
      filter({ run: "run-a", session: "run-a:1" }),
    );
    expect(ids(out.edges)).toEqual(["shared-a-one"]);
    // a-only has evidence from session 1 itself, though no link from it.
    expect(ids(out.nodes)).toEqual(["a-one", "a-only", "shared"]);
    expect(runFilterCount(filter({ run: "run-a", session: "run-a:1" }))).toBe(
      2,
    );
  });

  it("ignores a session without a run", () => {
    const out = applyRunFilter(nodes, edges, filter({ session: "run-a:1" }));
    expect(out.edges).toBe(edges);
  });

  it("keeps an endpoint of a kept link even when it fails the test itself", () => {
    const out = applyRunFilter(
      [node("x", { ...B }), node("y", { ...A })],
      [edge("x", "y", { ...A })],
      filter({ run: "run-a" }),
    );
    expect(ids(out.nodes)).toEqual(["x", "y"]);
  });
});

describe("date range", () => {
  it("is inclusive at both ends, in local days", () => {
    const item = {
      firstAt: local(5, 0, 0),
      lastAt: local(5, 23, 59),
    };
    expect(passesRunFilter(item, filter({ from: "2026-11-05" }))).toBe(true);
    expect(passesRunFilter(item, filter({ to: "2026-11-05" }))).toBe(true);
    expect(
      passesRunFilter(item, filter({ from: "2026-11-05", to: "2026-11-05" })),
    ).toBe(true);
    expect(passesRunFilter(item, filter({ from: "2026-11-06" }))).toBe(false);
    expect(passesRunFilter(item, filter({ to: "2026-11-04" }))).toBe(false);
  });

  it("keeps a range that overlaps the chosen days", () => {
    const item = { firstAt: local(3), lastAt: local(9) };
    expect(
      passesRunFilter(item, filter({ from: "2026-11-05", to: "2026-11-06" })),
    ).toBe(true);
    expect(
      passesRunFilter(item, filter({ from: "2026-11-09", to: "2026-11-20" })),
    ).toBe(true);
    expect(
      passesRunFilter(item, filter({ from: "2026-11-10", to: "2026-11-20" })),
    ).toBe(false);
  });

  it("uses the one timestamp an item has", () => {
    expect(
      passesRunFilter({ lastAt: local(5) }, filter({ from: "2026-11-05" })),
    ).toBe(true);
    expect(
      passesRunFilter({ firstAt: local(5) }, filter({ to: "2026-11-04" })),
    ).toBe(false);
  });

  it("keeps undated items only while no date is chosen", () => {
    expect(passesRunFilter({}, NO_RUN_FILTER)).toBe(true);
    expect(passesRunFilter({ ...B }, filter({ run: "run-b" }))).toBe(true);
    expect(passesRunFilter({}, filter({ from: "2026-11-01" }))).toBe(false);
    expect(passesRunFilter({}, filter({ to: "2026-11-30" }))).toBe(false);

    const out = applyRunFilter(nodes, edges, filter({ from: "2026-11-09" }));
    expect(ids(out.edges)).toEqual(["shared-b-only"]);
    expect(ids(out.nodes)).toEqual(["b-only", "shared"]);
  });

  it("composes with the run", () => {
    const out = applyRunFilter(
      nodes,
      edges,
      filter({ run: "run-a", from: "2026-11-04", to: "2026-11-04" }),
    );
    expect(ids(out.edges)).toEqual(["shared-a-one"]);
  });
});

describe("sessionsOfRun", () => {
  it("lists a run's sessions in order", () => {
    expect(sessionsOfRun([...nodes, ...edges], "run-a")).toEqual([0, 1]);
    expect(sessionsOfRun([...nodes, ...edges], "run-b")).toEqual([0]);
    expect(sessionsOfRun([...nodes, ...edges], "run")).toEqual([]);
    expect(sessionsOfRun([{ sessions: ["r:10", "r:2", "r:2"] }], "r")).toEqual([
      2, 10,
    ]);
  });
});

describe("withFilteredDegree", () => {
  it("recounts links inside the filtered edges and ranks by them", () => {
    const nodes = [
      { id: "a", degree: 40, weight: 9 },
      { id: "b", degree: 2, weight: 1 },
      { id: "c", degree: 5, weight: 3 },
    ];
    const edges = [
      { source: "b", target: "c" },
      { source: "b", target: "a" },
    ];
    const result = withFilteredDegree(nodes, edges);
    expect(result.nodes.map((n) => [n.id, n.degree])).toEqual([
      ["b", 2],
      ["a", 1],
      ["c", 1],
    ]);
    expect(result.edges).toBe(edges);
  });
});
