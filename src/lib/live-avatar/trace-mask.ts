import type { Outline } from "./outline";

// Specks smaller than this part of the picture are slips of the brush.
const SPECK = 0.00008;
const MAX_POINTS = 190;
const MAX_RINGS = 8;

type Point = [number, number];

// Every edge of the painted area, as closed rings of points in cells: where
// the paint crosses half strength between one cell's middle and the next.
function ringsOf(mask: ArrayLike<number>, side: number): Point[][] {
  const read = (x: number, y: number) =>
    x < 0 || y < 0 || x >= side || y >= side ? 0 : (mask[y * side + x] ?? 0);
  // A crossing is named by the cell it starts from and the way it runs.
  const name = (x: number, y: number, down: boolean) =>
    ((y + 1) * (side + 2) + x + 1) * 2 + (down ? 1 : 0);
  const places = new Map<number, Point>();
  const nextOf = new Map<number, number>();
  const cross = (x: number, y: number, down: boolean) => {
    const id = name(x, y, down);
    if (!places.has(id)) {
      const a = read(x, y);
      const b = down ? read(x, y + 1) : read(x + 1, y);
      const t = (127.5 - a) / (b - a);
      places.set(id, [x + 0.5 + (down ? 0 : t), y + 0.5 + (down ? t : 0)]);
    }
    return id;
  };
  for (let y = -1; y < side; y += 1) {
    for (let x = -1; x < side; x += 1) {
      const a = read(x, y) > 127.5;
      const b = read(x + 1, y) > 127.5;
      const c = read(x + 1, y + 1) > 127.5;
      const d = read(x, y + 1) > 127.5;
      if (a === b && b === c && c === d) continue;
      const top = () => cross(x, y, false);
      const right = () => cross(x + 1, y, true);
      const bottom = () => cross(x, y + 1, false);
      const left = () => cross(x, y, true);
      // Each corner that differs from the one before it starts or ends a
      // stretch; walking with the paint on one side keeps rings in order.
      const starts: number[] = [];
      const ends: number[] = [];
      if (!a && b) starts.push(top());
      if (a && !b) ends.push(top());
      if (!b && c) starts.push(right());
      if (b && !c) ends.push(right());
      if (!c && d) starts.push(bottom());
      if (c && !d) ends.push(bottom());
      if (!d && a) starts.push(left());
      if (d && !a) ends.push(left());
      if (starts.length === 1) nextOf.set(starts[0]!, ends[0]!);
      else if (a) {
        // Two opposite corners: each is kept as a corner of its own.
        nextOf.set(left(), top());
        nextOf.set(right(), bottom());
      } else {
        nextOf.set(top(), right());
        nextOf.set(bottom(), left());
      }
    }
  }
  const rings: Point[][] = [];
  while (nextOf.size > 0) {
    const ring: Point[] = [];
    let at = nextOf.keys().next().value;
    while (at !== undefined && nextOf.has(at)) {
      ring.push(places.get(at)!);
      const next = nextOf.get(at);
      nextOf.delete(at);
      at = next;
    }
    rings.push(ring);
  }
  return rings;
}

function areaOf(ring: Point[]): number {
  let twice = 0;
  ring.forEach(([x, y], i) => {
    const [nx, ny] = ring[(i + 1) % ring.length]!;
    twice += x * ny - nx * y;
  });
  return Math.abs(twice) / 2;
}

// Drops the points a straight line can do without, never moving the edge by
// more than `slack` cells.
function simplify(points: Point[], slack: number): Point[] {
  const keep = new Uint8Array(points.length);
  const far = points.reduce(
    (best, [x, y], i) => {
      const d = Math.hypot(x - points[0]![0], y - points[0]![1]);
      return d > best.d ? { d, i } : best;
    },
    { d: -1, i: 0 },
  ).i;
  const closed = [...points, points[0]!];
  keep[0] = 1;
  keep[far] = 1;
  const spans: Point[] = [
    [0, far],
    [far, points.length],
  ];
  while (spans.length > 0) {
    const [from, to] = spans.pop()!;
    const [ax, ay] = closed[from]!;
    const [bx, by] = closed[to]!;
    const length = Math.hypot(bx - ax, by - ay) || 1;
    let worst = slack;
    let at = -1;
    for (let i = from + 1; i < to; i += 1) {
      const [x, y] = closed[i]!;
      const off =
        Math.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / length;
      if (off > worst) {
        worst = off;
        at = i;
      }
    }
    if (at < 0) continue;
    keep[at] = 1;
    spans.push([from, at], [at, to]);
  }
  return points.filter((_, i) => keep[i]);
}

// The outline of what is painted on a square mask (0 to 255 per cell). Null
// when there is nothing there.
export function traceMask(
  mask: ArrayLike<number>,
  side: number,
): Outline | null {
  const rings = ringsOf(mask, side)
    .map((ring) => ({ ring, area: areaOf(ring) }))
    .filter(({ area }) => area >= SPECK * side * side)
    .sort((a, b) => b.area - a.area)
    .slice(0, MAX_RINGS)
    .map(({ ring }) => {
      let slack = 0.3;
      let points = simplify(ring, slack);
      while (points.length > MAX_POINTS) {
        slack *= 1.5;
        points = simplify(ring, slack);
      }
      return points;
    })
    .filter((points) => points.length >= 3);
  if (rings.length === 0) return null;
  return rings.map((points) =>
    points.flatMap(([x, y]) => [x / side, y / side]),
  );
}
