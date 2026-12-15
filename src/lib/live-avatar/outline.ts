// The exact edge of a part: closed rings, each a flat list of x, y pairs in
// fractions of the picture. A ring inside another cuts a hole in it.
export type Outline = number[][];

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

// An oval as a ring.
export function ovalRing({
  cx,
  cy,
  rx,
  ry,
}: {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}): number[] {
  const points = 48;
  return Array.from({ length: points }, (_, i) => {
    const turn = (i / points) * Math.PI * 2;
    return [cx + rx * Math.cos(turn), cy + ry * Math.sin(turn)];
  }).flat();
}

export function boxOf(outline: Outline): Box {
  const box = { x0: 1, y0: 1, x1: 0, y1: 0 };
  for (const ring of outline) {
    for (let i = 0; i + 1 < ring.length; i += 2) {
      box.x0 = Math.min(box.x0, ring[i]!);
      box.x1 = Math.max(box.x1, ring[i]!);
      box.y0 = Math.min(box.y0, ring[i + 1]!);
      box.y1 = Math.max(box.y1, ring[i + 1]!);
    }
  }
  return box;
}

// How much of the picture a ring takes in, below 0 if it runs the other way.
function areaOf(ring: number[]) {
  let twice = 0;
  for (let i = 0; i + 1 < ring.length; i += 2) {
    const next = (i + 2) % ring.length;
    twice += ring[i]! * ring[next + 1]! - ring[next]! * ring[i + 1]!;
  }
  return twice / 2;
}

// The outline without its small holes, which are glints and shadows. A large
// one, like the gap under an arm, is really there.
export function plugged(outline: Outline): Outline {
  const areas = outline.map(areaOf);
  const main = areas.reduce(
    (most, area) => (Math.abs(area) > Math.abs(most) ? area : most),
    0,
  );
  return outline.filter((_, i) => {
    const share = areas[i]! / main;
    return share > 0 || share < -0.2;
  });
}

// Whether a point is inside the outline, and not in a hole in it.
export function holds(outline: Outline, x: number, y: number) {
  let inside = false;
  for (const ring of outline) {
    for (let i = 0; i + 1 < ring.length; i += 2) {
      const next = (i + 2) % ring.length;
      const [ax, ay, bx, by] = [
        ring[i]!,
        ring[i + 1]!,
        ring[next]!,
        ring[next + 1]!,
      ];
      if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay))
        inside = !inside;
    }
  }
  return inside;
}

export function mapOutline(
  outline: Outline,
  toX: (x: number) => number,
  toY: (y: number) => number,
): Outline {
  return outline.map((ring) =>
    ring.map((value, i) => (i % 2 === 0 ? toX(value) : toY(value))),
  );
}

// The outline as an SVG path, on a picture `side` units wide.
export function outlinePath(outline: Outline, side: number): string {
  return outline
    .map((ring) => {
      let path = "";
      for (let i = 0; i + 1 < ring.length; i += 2) {
        path += `${i === 0 ? "M" : "L"}${(ring[i]! * side).toFixed(3)} ${(ring[i + 1]! * side).toFixed(3)}`;
      }
      return `${path}Z`;
    })
    .join("");
}

// The point on the outline nearest to another one.
export function nearestOn(outline: Outline, x: number, y: number) {
  let best = { x, y };
  let least = Infinity;
  for (const ring of outline) {
    for (let i = 0; i + 1 < ring.length; i += 2) {
      const far = Math.hypot(ring[i]! - x, ring[i + 1]! - y);
      if (far < least) {
        least = far;
        best = { x: ring[i]!, y: ring[i + 1]! };
      }
    }
  }
  return best;
}

// The middle of the piece of outline within `reach` of a point, weighed by
// length so that it doesn't matter how many points each stretch has.
export function middleNear(
  outline: Outline,
  { x, y }: { x: number; y: number },
  reach: number,
) {
  let sumX = 0;
  let sumY = 0;
  let total = 0;
  for (const ring of outline) {
    const count = ring.length;
    for (let i = 0; i + 1 < count; i += 2) {
      const x0 = ring[i]!;
      const y0 = ring[i + 1]!;
      const x1 = ring[(i + 2) % count]!;
      const y1 = ring[(i + 3) % count]!;
      const length = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(1, Math.ceil(length / 0.004));
      for (let step = 0; step < steps; step += 1) {
        const t = (step + 0.5) / steps;
        const px = x0 + (x1 - x0) * t;
        const py = y0 + (y1 - y0) * t;
        if (Math.hypot(px - x, py - y) > reach) continue;
        sumX += (px * length) / steps;
        sumY += (py * length) / steps;
        total += length / steps;
      }
    }
  }
  return total > 0 ? { x: sumX / total, y: sumY / total } : { x, y };
}

// The outline as a string pulled tight around it would lie, and how much of
// what that holds the largest ring fills, 0 to 1: near 1 for an eye, about
// half for a crescent, less for something ragged.
export function hullOf(outline: Outline): { hull: Outline; filled: number } {
  const points: [number, number][] = [];
  for (const ring of outline)
    for (let i = 0; i + 1 < ring.length; i += 2)
      points.push([ring[i]!, ring[i + 1]!]);
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: [number, number][]) => {
    const side: [number, number][] = [];
    for (const [x, y] of list) {
      while (side.length > 1) {
        const [ax, ay] = side[side.length - 2]!;
        const [bx, by] = side[side.length - 1]!;
        if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) > 0) break;
        side.pop();
      }
      side.push([x, y]);
    }
    return side.slice(0, -1);
  };
  const ring = [...half(points), ...half([...points].reverse())].flat();
  const around = Math.abs(areaOf(ring));
  const largest = Math.max(...outline.map((one) => Math.abs(areaOf(one))));
  return {
    hull: [ring],
    filled: around > 0 ? largest / around : 0,
  };
}
