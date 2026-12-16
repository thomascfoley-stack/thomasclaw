import type { Vec3 } from "./space-math";

// The 3D layout: every kind of entity gets its own region of space (centres
// spread evenly over a sphere), entities gather around their kind's centre,
// links pull related ones toward each other and everything pushes apart a
// little, so a kind reads as a cloud and cross-kind links as bridges.
export interface LayoutNode {
  id: string;
  group: string;
}

export interface LayoutEdge {
  source: string;
  target: string;
  weight: number;
}

export interface SpaceLayout {
  ids: string[];
  indexOf: Map<string, number>;
  // x, y, z per node, in `ids` order.
  positions: Float32Array;
  groupOf: Int32Array;
  groups: string[];
  centres: Vec3[];
  // How far the layout reaches from the origin, for the camera and the fog.
  radius: number;
  // Runs one iteration; false once the layout has settled.
  step: () => boolean;
}

const SPACING = 22;
const FIRST_ITERATIONS = 150;
const INCREMENTAL_ITERATIONS = 50;
const GOLDEN_ANGLE = 2.399963;

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

// m points spread evenly over a sphere; a lone group sits at the origin.
export function sphereCentres(count: number, radius: number): Vec3[] {
  if (count <= 1) return [[0, 0, 0]];
  return Array.from({ length: count }, (_, i): Vec3 => {
    const y = 1 - (2 * (i + 0.5)) / count;
    const ring = Math.sqrt(1 - y * y);
    const angle = i * GOLDEN_ANGLE;
    return [
      Math.cos(angle) * ring * radius,
      y * radius * 0.7,
      Math.sin(angle) * ring * radius,
    ];
  });
}

// A point inside the unit ball, the same for the same id every time.
export function seedOffset(id: string): Vec3 {
  const u = hash(id) * 2 - 1;
  const angle = hash(`${id}#a`) * Math.PI * 2;
  const reach = Math.cbrt(hash(`${id}#r`));
  const ring = Math.sqrt(1 - u * u);
  return [
    Math.cos(angle) * ring * reach,
    u * reach,
    Math.sin(angle) * ring * reach,
  ];
}

export function createSpaceLayout(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  // Every group the graph can show, in a stable order, so a kind keeps its
  // place when a filter hides it.
  groups: string[],
  previous: ReadonlyMap<string, Vec3>,
): SpaceLayout {
  const count = nodes.length;
  const ids = nodes.map((n) => n.id);
  const indexOf = new Map(ids.map((id, i) => [id, i]));
  const groupIndex = new Map(groups.map((g, i) => [g, i]));
  const groupOf = new Int32Array(count);
  const sizes = new Array<number>(groups.length).fill(0);
  nodes.forEach((node, i) => {
    const g = groupIndex.get(node.group) ?? 0;
    groupOf[i] = g;
    sizes[g] = (sizes[g] ?? 0) + 1;
  });

  const shell = Math.max(70, SPACING * Math.cbrt(Math.max(count, 1)) * 1.15);
  const centres = sphereCentres(groups.length, shell);
  const positions = new Float32Array(count * 3);
  let placed = 0;
  nodes.forEach((node, i) => {
    const kept = previous.get(node.id);
    if (kept) {
      positions.set(kept, i * 3);
      placed += 1;
      return;
    }
    const g = groupOf[i]!;
    const centre = centres[g] ?? [0, 0, 0];
    const spread = SPACING * Math.cbrt(Math.max(sizes[g] ?? 1, 1)) * 0.9;
    const offset = seedOffset(node.id);
    positions[i * 3] = centre[0] + offset[0] * spread;
    positions[i * 3 + 1] = centre[1] + offset[1] * spread;
    positions[i * 3 + 2] = centre[2] + offset[2] * spread;
  });

  const links = edges
    .map((e) => ({
      a: indexOf.get(e.source),
      b: indexOf.get(e.target),
      weight: e.weight,
    }))
    .filter(
      (l): l is { a: number; b: number; weight: number } =>
        l.a !== undefined && l.b !== undefined && l.a !== l.b,
    );
  const maxWeight = Math.max(1, ...links.map((l) => l.weight));

  const total =
    count > 0 && placed === count
      ? 0
      : placed > 0
        ? INCREMENTAL_ITERATIONS
        : FIRST_ITERATIONS;
  let remaining = total;
  const push = new Float32Array(count * 3);

  const step = () => {
    if (remaining <= 0 || count === 0) return false;
    // Cools from a full spacing per step to a nudge.
    const heat = SPACING * (0.08 + 0.92 * (remaining / Math.max(total, 1)));
    push.fill(0);

    for (let i = 0; i < count; i++) {
      const ix = positions[i * 3]!;
      const iy = positions[i * 3 + 1]!;
      const iz = positions[i * 3 + 2]!;
      for (let j = i + 1; j < count; j++) {
        let dx = ix - positions[j * 3]!;
        let dy = iy - positions[j * 3 + 1]!;
        let dz = iz - positions[j * 3 + 2]!;
        let d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 0.01) {
          dx = 0.1 + (i % 7) * 0.01;
          dy = 0.1 + (j % 5) * 0.01;
          dz = 0.1;
          d2 = dx * dx + dy * dy + dz * dz;
        }
        // Past a few spacings two entities stop noticing each other, which
        // keeps the clouds from pushing each other out of their regions.
        if (d2 > SPACING * SPACING * 36) continue;
        const force = (SPACING * SPACING) / d2;
        dx *= force;
        dy *= force;
        dz *= force;
        push[i * 3] = push[i * 3]! + dx;
        push[i * 3 + 1] = push[i * 3 + 1]! + dy;
        push[i * 3 + 2] = push[i * 3 + 2]! + dz;
        push[j * 3] = push[j * 3]! - dx;
        push[j * 3 + 1] = push[j * 3 + 1]! - dy;
        push[j * 3 + 2] = push[j * 3 + 2]! - dz;
      }
    }

    for (const link of links) {
      const dx = positions[link.b * 3]! - positions[link.a * 3]!;
      const dy = positions[link.b * 3 + 1]! - positions[link.a * 3 + 1]!;
      const dz = positions[link.b * 3 + 2]! - positions[link.a * 3 + 2]!;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.01;
      // Same-kind links pull hard; a cross-kind link only leans the two
      // toward each other so both stay in their own cloud.
      const same = groupOf[link.a] === groupOf[link.b];
      const pull =
        ((d - SPACING) / SPACING) *
        (same ? 1 : 0.5) *
        (0.5 + 0.5 * Math.sqrt(link.weight / maxWeight));
      const fx = (dx / d) * pull * SPACING * 0.5;
      const fy = (dy / d) * pull * SPACING * 0.5;
      const fz = (dz / d) * pull * SPACING * 0.5;
      push[link.a * 3] = push[link.a * 3]! + fx;
      push[link.a * 3 + 1] = push[link.a * 3 + 1]! + fy;
      push[link.a * 3 + 2] = push[link.a * 3 + 2]! + fz;
      push[link.b * 3] = push[link.b * 3]! - fx;
      push[link.b * 3 + 1] = push[link.b * 3 + 1]! - fy;
      push[link.b * 3 + 2] = push[link.b * 3 + 2]! - fz;
    }

    for (let i = 0; i < count; i++) {
      const centre = centres[groupOf[i]!] ?? [0, 0, 0];
      let fx = push[i * 3]! + (centre[0] - positions[i * 3]!) * 0.12;
      let fy = push[i * 3 + 1]! + (centre[1] - positions[i * 3 + 1]!) * 0.12;
      let fz = push[i * 3 + 2]! + (centre[2] - positions[i * 3 + 2]!) * 0.12;
      const length = Math.sqrt(fx * fx + fy * fy + fz * fz);
      if (length > heat) {
        fx = (fx / length) * heat;
        fy = (fy / length) * heat;
        fz = (fz / length) * heat;
      }
      positions[i * 3] = positions[i * 3]! + fx;
      positions[i * 3 + 1] = positions[i * 3 + 1]! + fy;
      positions[i * 3 + 2] = positions[i * 3 + 2]! + fz;
    }

    remaining -= 1;
    return remaining > 0;
  };

  const largest = Math.max(1, ...sizes);
  return {
    ids,
    indexOf,
    positions,
    groupOf,
    groups,
    centres,
    radius: shell + SPACING * Math.cbrt(largest) * 1.4,
    step,
  };
}

// The middle and reach of each group's entities as they stand now; nothing for
// a group of one, which its own name says enough about.
export function groupClouds(
  layout: SpaceLayout,
): Array<{ centre: Vec3; reach: number; count: number } | null> {
  const sums = layout.groups.map(() => [0, 0, 0, 0]);
  const count = layout.ids.length;
  for (let i = 0; i < count; i++) {
    const sum = sums[layout.groupOf[i]!];
    if (!sum) continue;
    sum[0] = sum[0]! + layout.positions[i * 3]!;
    sum[1] = sum[1]! + layout.positions[i * 3 + 1]!;
    sum[2] = sum[2]! + layout.positions[i * 3 + 2]!;
    sum[3] = sum[3]! + 1;
  }
  const centres = sums.map((sum): Vec3 | null =>
    sum[3]! > 1
      ? [sum[0]! / sum[3]!, sum[1]! / sum[3]!, sum[2]! / sum[3]!]
      : null,
  );
  const reach = layout.groups.map(() => 0);
  for (let i = 0; i < count; i++) {
    const g = layout.groupOf[i]!;
    const centre = centres[g];
    if (!centre) continue;
    const d = Math.hypot(
      layout.positions[i * 3]! - centre[0],
      layout.positions[i * 3 + 1]! - centre[1],
      layout.positions[i * 3 + 2]! - centre[2],
    );
    reach[g] = Math.max(reach[g] ?? 0, d);
  }
  return centres.map((centre, g) =>
    centre
      ? { centre, reach: Math.max(reach[g] ?? 0, SPACING), count: sums[g]![3]! }
      : null,
  );
}
