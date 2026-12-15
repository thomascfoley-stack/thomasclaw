import { largestPatch, oddOf } from "./iris";
import { rimOf } from "./layers";
import type { Outline } from "./outline";
import { distanceTo, fillGaps, fillOutline } from "./raster";

interface Ellipse {
  cx: number;
  cy: number;
  // Half its longer side, half its shorter one, and which way the longer runs.
  long: number;
  short: number;
  cos: number;
  sin: number;
}

// Solves as many equations as there are unknowns; each row ends with what it
// comes to. Null when they don't settle it.
function solve(rows: number[][]): number[] | null {
  const count = rows.length;
  for (let r = 0; r < count; r += 1) {
    let pivot = r;
    for (let k = r + 1; k < count; k += 1)
      if (Math.abs(rows[k]![r]!) > Math.abs(rows[pivot]![r]!)) pivot = k;
    [rows[r], rows[pivot]] = [rows[pivot]!, rows[r]!];
    if (Math.abs(rows[r]![r]!) < 1e-9) return null;
    for (let k = 0; k < count; k += 1) {
      if (k === r) continue;
      const by = rows[k]![r]! / rows[r]![r]!;
      for (let j = r; j <= count; j += 1) rows[k]![j]! -= by * rows[r]![j]!;
    }
  }
  return rows.map((row, r) => row[count]! / row[r]!);
}

// The ellipse closest to some points (x, y pairs), upright or at any angle.
// Null when they don't lie on one.
function ellipseThrough(
  points: [number, number][],
  tilted: boolean,
): Ellipse | null {
  const count = tilted ? 5 : 4;
  if (points.length < 2 * count) return null;
  const midX = points.reduce((sum, [x]) => sum + x, 0) / points.length;
  const midY = points.reduce((sum, [, y]) => sum + y, 0) / points.length;
  const spread = points.reduce(
    (most, [x, y]) => Math.max(most, Math.hypot(x - midX, y - midY)),
    1,
  );
  // Least squares for a x^2 + b y^2 + c x + d y + e x y = 1 around their
  // middle.
  const rows = Array.from({ length: count }, () =>
    Array.from({ length: count + 1 }, () => 0),
  );
  for (const point of points) {
    const x = (point[0] - midX) / spread;
    const y = (point[1] - midY) / spread;
    const terms = [x * x, y * y, x, y, ...(tilted ? [x * y] : []), 1];
    rows.forEach((row, r) => {
      for (let k = 0; k <= count; k += 1) row[k]! += terms[r]! * terms[k]!;
    });
  }
  const [a, b, c, d, e = 0] = solve(rows) ?? [];
  if (a === undefined || b === undefined) return null;
  const turn = 4 * a * b - e * e;
  if (!(turn > 1e-6 && a + b > 0)) return null;
  const x = (e * d! - 2 * b * c!) / turn;
  const y = (e * c! - 2 * a * d!) / turn;
  const scale = 1 + a * x * x + b * y * y + e * x * y;
  // How steeply it rises along its longer and its shorter side.
  const gap = Math.hypot(a - b, e);
  const gentle = (a + b - gap) / 2;
  const steep = (a + b + gap) / 2;
  if (!(gentle > 0 && scale > 0)) return null;
  const angle = Math.atan2(-e, b - a) / 2;
  return {
    cx: midX + x * spread,
    cy: midY + y * spread,
    long: Math.sqrt(scale / gentle) * spread,
    short: Math.sqrt(scale / steep) * spread,
    cos: Math.cos(angle),
    sin: Math.sin(angle),
  };
}

// Where a place is in an ellipse: 0 in its middle and 1 on its rim, and which
// way from the middle.
function placeIn(
  { cx, cy, long, short, cos, sin }: Ellipse,
  x: number,
  y: number,
) {
  const px = x - cx;
  const py = y - cy;
  const u = (px * cos + py * sin) / long;
  const v = (py * cos - px * sin) / short;
  return { far: Math.hypot(u, v), angle: Math.atan2(v, u) };
}

// What lies around a patch, without what it has all around it, such as the
// glint in an iris.
function outsideOf(patch: Uint8Array, size: number) {
  const outside = new Uint8Array(size * size);
  const queue = patch[0] ? [] : [0];
  if (!patch[0]) outside[0] = 1;
  for (const i of queue) {
    const x = i % size;
    for (const next of [
      x > 0 ? i - 1 : -1,
      x < size - 1 ? i + 1 : -1,
      i - size,
      i + size,
    ]) {
      if (next < 0 || next >= patch.length) continue;
      if (patch[next] || outside[next]) continue;
      outside[next] = 1;
      queue.push(next);
    }
  }
  return outside;
}

// The whole iris of an eye that something in front covers part of, from the
// rim of it that shows. `known` marks the pixels that show the eye, and
// `toFront` is how far each is from what covers it. Null when no iris goes on
// under there.
function irisUnder(
  size: number,
  cells: number[],
  odd: Uint8Array,
  known: Uint8Array,
  toFront: Float32Array,
): { whole: Ellipse; iris: number[] } | null {
  const near = rimOf(size) + 1.5;
  const starts = cells.filter((i) => toFront[i]! <= near);
  const iris = largestPatch(starts, odd, size);
  if (iris.length < cells.length * 0.03) return null;
  const mine = new Uint8Array(size * size);
  for (const i of iris) mine[i] = 1;
  const around = outsideOf(mine, size);
  const rim: [number, number][] = [];
  for (const i of iris) {
    for (const next of [i - 1, i + 1, i - size, i + size]) {
      if (!around[next] || !known[next]) continue;
      rim.push([
        ((i % size) + (next % size)) / 2,
        (Math.floor(i / size) + Math.floor(next / size)) / 2,
      ]);
    }
  }
  // What lies right beside the front, where the iris goes under it.
  const beside = cells.filter((i) => toFront[i]! <= near);
  const crossing = beside.filter((i) => !around[i]).length;
  // It has to go along the rim that shows, and under the front where the iris
  // does: that tells its length, however little of it shows.
  const missOf = (whole: Ellipse) => {
    const { long, short } = whole;
    if (long > Math.sqrt(cells.length) || long > 2.5 * short) return 1;
    const slack = Math.max(1, 0.06 * short);
    const off = rim.filter(
      ([x, y]) => Math.abs(placeIn(whole, x, y).far - 1) * short > slack,
    );
    if (off.length > 0.15 * rim.length) return 1;
    const wrong = beside.filter((i) => {
      const { far } = placeIn(whole, i % size, Math.floor(i / size));
      return far < 1 === (around[i] === 1);
    });
    return wrong.length / crossing;
  };
  const [best] = [false, true]
    .flatMap((tilted) => ellipseThrough(rim, tilted) ?? [])
    .map((whole) => ({ whole, iris, miss: missOf(whole) }))
    .sort((a, b) => a.miss - b.miss);
  return best && best.miss < 0.12 ? best : null;
}

// Paints in the hidden side of an eye that is partly behind something, from
// the side that shows: an iris that goes on under there is made whole, each of
// its rings carrying on in the colour it has on either side, with the white of
// the eye around it. Changes `source`. `seen` is the part of the eye that shows, `whole` all
// of it, and `front` marks the pixels that are covered.
export function fillEye(
  source: Float32Array,
  size: number,
  seen: Outline,
  whole: Outline,
  front: Uint8Array,
) {
  const shown = fillOutline(seen, size);
  const all = fillOutline(whole, size);
  const toFront = distanceTo((i) => front[i] === 1, size, size);
  const rim = rimOf(size);
  const known = Uint8Array.from(shown, (part, i) =>
    part >= 0.95 && toFront[i]! > rim ? 1 : 0,
  );
  const cells: number[] = [];
  known.forEach((on, i) => {
    if (on) cells.push(i);
  });
  if (cells.length === 0) return;
  const original = source.slice();
  const filled = source.slice();
  fillGaps(filled, known, size, size);

  const { odd } = oddOf(source, size, cells);
  const under = irisUnder(size, cells, odd, known, toFront);
  const toOdd = distanceTo((i) => odd[i] === 1, size, size);
  const clean = Uint8Array.from(known, (on, i) =>
    on && toOdd[i]! > 1.5 ? 1 : 0,
  );
  if (!under || !clean.includes(1)) {
    all.forEach((part, i) => {
      if (part < 0.5 || toFront[i]! > rim) return;
      source.set(filled.subarray(i * 4, i * 4 + 4), i * 4);
    });
    return;
  }

  const { whole: oval, iris } = under;
  const white = original.slice();
  fillGaps(white, clean, size, size);
  const mine = new Uint8Array(size * size);
  for (const i of iris) mine[i] = 1;
  // For a ring of which nothing shows.
  const nearby = original.slice();
  fillGaps(nearby, mine, size, size);
  const { cx, cy, long, short, cos, sin } = oval;
  all.forEach((part, i) => {
    if (part < 0.5 || toFront[i]! > rim) return;
    const x = i % size;
    const { far, angle } = placeIn(oval, x, (i - x) / size);
    const cover = Math.min(1, Math.max(0, (1 - far) * short + 0.5));
    // Along its ring, both ways, to the first place that shows.
    const step = 1 / Math.max(1, far * long);
    const found = [1, -1].flatMap((way) => {
      for (let turn = step; cover > 0 && turn < Math.PI; turn += step) {
        const u = far * long * Math.cos(angle + way * turn);
        const v = far * short * Math.sin(angle + way * turn);
        const px = Math.round(cx + u * cos - v * sin);
        const py = Math.round(cy + u * sin + v * cos);
        if (px < 0 || py < 0 || px >= size || py >= size) continue;
        if (mine[py * size + px])
          return [{ at: (py * size + px) * 4, weight: 1 / turn }];
      }
      return [];
    });
    const total = found.reduce((sum, { weight }) => sum + weight, 0);
    for (let k = 0; k < 4; k += 1) {
      const back = white[i * 4 + k]!;
      let ring = total > 0 ? 0 : nearby[i * 4 + k]!;
      for (const { at, weight } of found)
        ring += (original[at + k]! * weight) / total;
      source[i * 4 + k] = back + (ring - back) * cover;
    }
  });
}
