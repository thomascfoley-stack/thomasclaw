import { describe, expect, it } from "vitest";
import {
  createSpaceLayout,
  groupClouds,
  seedOffset,
  sphereCentres,
  type LayoutEdge,
  type LayoutNode,
} from "./space-layout";
import type { Vec3 } from "./space-math";

const groups = ["person", "company", "topic"];
const nodes: LayoutNode[] = Array.from({ length: 60 }, (_, i) => ({
  id: `n${i}`,
  group: groups[i % 3]!,
}));
const edges: LayoutEdge[] = Array.from({ length: 50 }, (_, i) => ({
  source: `n${i}`,
  target: `n${(i * 7 + 3) % 60}`,
  weight: 1 + (i % 4),
}));

function settle(layout: ReturnType<typeof createSpaceLayout>): number {
  let steps = 0;
  while (layout.step()) steps += 1;
  return steps;
}

const gap = (a: Vec3, b: Vec3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe("space layout", () => {
  it("gives every kind its own cloud, apart from the others", () => {
    const layout = createSpaceLayout(nodes, edges, groups, new Map());
    settle(layout);
    const clouds = groupClouds(layout);
    expect(clouds.every((c) => c?.count === 20)).toBe(true);
    for (let a = 0; a < 3; a++) {
      for (let b = a + 1; b < 3; b++) {
        expect(gap(clouds[a]!.centre, clouds[b]!.centre)).toBeGreaterThan(
          Math.max(clouds[a]!.reach, clouds[b]!.reach),
        );
      }
    }
    expect([...layout.positions].every(Number.isFinite)).toBe(true);
  });

  it("makes no cloud of a single entity", () => {
    const layout = createSpaceLayout(
      [...nodes.slice(0, 4), { id: "lone", group: "place" }],
      [],
      [...groups, "place"],
      new Map(),
    );
    expect(groupClouds(layout).map((c) => c?.count)).toEqual([
      2,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("keeps entities apart from each other", () => {
    const layout = createSpaceLayout(nodes, edges, groups, new Map());
    settle(layout);
    let closest = Infinity;
    for (let i = 0; i < 60; i++) {
      for (let j = i + 1; j < 60; j++) {
        closest = Math.min(
          closest,
          Math.hypot(
            layout.positions[i * 3]! - layout.positions[j * 3]!,
            layout.positions[i * 3 + 1]! - layout.positions[j * 3 + 1]!,
            layout.positions[i * 3 + 2]! - layout.positions[j * 3 + 2]!,
          ),
        );
      }
    }
    expect(closest).toBeGreaterThan(3);
  });

  it("lays out the same graph the same way every time", () => {
    const a = createSpaceLayout(nodes, edges, groups, new Map());
    const b = createSpaceLayout(nodes, edges, groups, new Map());
    settle(a);
    settle(b);
    expect([...a.positions]).toEqual([...b.positions]);
  });

  it("leaves everything where it was when nothing is new", () => {
    const first = createSpaceLayout(nodes, edges, groups, new Map());
    settle(first);
    const kept = new Map<string, Vec3>(
      first.ids.map((id, i) => [
        id,
        [
          first.positions[i * 3]!,
          first.positions[i * 3 + 1]!,
          first.positions[i * 3 + 2]!,
        ],
      ]),
    );
    const again = createSpaceLayout(nodes, edges, groups, kept);
    expect(again.step()).toBe(false);
    expect([...again.positions]).toEqual([...first.positions]);
  });

  it("settles a newcomer in fewer steps than a first layout", () => {
    const first = createSpaceLayout(nodes, edges, groups, new Map());
    const firstSteps = settle(first);
    const kept = new Map<string, Vec3>(
      first.ids.map((id, i) => [
        id,
        [
          first.positions[i * 3]!,
          first.positions[i * 3 + 1]!,
          first.positions[i * 3 + 2]!,
        ],
      ]),
    );
    const more = createSpaceLayout(
      [...nodes, { id: "new", group: "topic" }],
      edges,
      groups,
      kept,
    );
    expect(settle(more)).toBeLessThan(firstSteps);
  });

  it("copes with an empty graph and a single kind", () => {
    const empty = createSpaceLayout([], [], groups, new Map());
    expect(empty.step()).toBe(false);
    expect(sphereCentres(1, 100)).toEqual([[0, 0, 0]]);
    expect(sphereCentres(5, 100)).toHaveLength(5);
  });

  it("seeds inside the unit ball, the same for the same id", () => {
    const a = seedOffset("x");
    expect(Math.hypot(a[0], a[1], a[2])).toBeLessThanOrEqual(1.0001);
    expect(seedOffset("x")).toEqual(a);
    expect(seedOffset("y")).not.toEqual(a);
  });
});
