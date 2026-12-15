import type { Outline } from "./outline";

// A place on an outline to take hold of: one of the points of one of its
// rings.
export interface OutlineGrip {
  ring: number;
  point: number;
}

// How far apart the points of an outline that is shaped by hand are, and how
// many a ring has at least and at most.
const GAP = 0.004;
const FEWEST = 32;
const MOST = 180;

const lengthOf = (ring: number[], point: number) => {
  const at = point * 2;
  const next = (at + 2) % ring.length;
  return Math.hypot(ring[next]! - ring[at]!, ring[next + 1]! - ring[at + 1]!);
};

// How far along its ring each point is, and the length of the whole ring.
function alongOf(ring: number[]) {
  let whole = 0;
  const along = Array.from({ length: ring.length / 2 }, (_, point) => {
    const here = whole;
    whole += lengthOf(ring, point);
    return here;
  });
  return { along, whole };
}

// The point of an outline nearest to a place on the picture.
export function gripNear(outline: Outline, x: number, y: number): OutlineGrip {
  let best = { ring: 0, point: 0 };
  let least = Infinity;
  outline.forEach((ring, r) => {
    for (let point = 0; point * 2 < ring.length; point += 1) {
      const far = Math.hypot(ring[point * 2]! - x, ring[point * 2 + 1]! - y);
      if (far >= least) continue;
      least = far;
      best = { ring: r, point };
    }
  });
  return best;
}

// The same outline with its points spread evenly, so that all of it bends
// alike. Each ring starts at its point nearest to `from`.
export function evenOutline(
  outline: Outline,
  from: { x: number; y: number } | null,
): Outline {
  return outline.map((ring) => {
    const first = from ? gripNear([ring], from.x, from.y).point * 2 : 0;
    const turned = [...ring.slice(first), ...ring.slice(0, first)];
    const { along, whole } = alongOf(turned);
    if (whole === 0) return turned;
    const count = Math.min(MOST, Math.max(FEWEST, Math.round(whole / GAP)));
    let point = 0;
    return Array.from({ length: count }, (_, i) => {
      const at = (i / count) * whole;
      while (point + 1 < along.length && along[point + 1]! <= at) point += 1;
      const length = lengthOf(turned, point);
      const part = length > 0 ? (at - along[point]!) / length : 0;
      const here = point * 2;
      const next = (here + 2) % turned.length;
      return [0, 1].map(
        (k) =>
          turned[here + k]! + (turned[next + k]! - turned[here + k]!) * part,
      );
    }).flat();
  });
}

// Where to show the dots on an outline, about `apart` from each other.
export function gripsOf(outline: Outline, apart: number): OutlineGrip[] {
  return outline.flatMap((ring, r) => {
    const points = ring.length / 2;
    const { whole } = alongOf(ring);
    const count = Math.min(points, 28, Math.max(6, Math.round(whole / apart)));
    return Array.from({ length: count }, (_, i) => ({
      ring: r,
      point: Math.round((i / count) * points) % points,
    }));
  });
}

// Pulls an outline along at one of its points. What lies within `reach` of it
// along the edge follows, less the further away it is, so the edge stays
// smooth and the rest stays where it is.
export function pullOutline(
  outline: Outline,
  grip: OutlineGrip,
  dx: number,
  dy: number,
  reach: number,
): Outline {
  return outline.map((ring, r) => {
    if (r !== grip.ring) return ring;
    const { along, whole } = alongOf(ring);
    const start = along[grip.point] ?? 0;
    return ring.map((value, i) => {
      const gap = Math.abs(along[i >> 1]! - start);
      const far = Math.min(gap, whole - gap) / Math.min(reach, whole / 2);
      if (far >= 1) return value;
      const share = (1 + Math.cos(Math.PI * far)) / 2;
      const moved = value + (i % 2 === 0 ? dx : dy) * share;
      return Math.min(1, Math.max(0, moved));
    });
  });
}
