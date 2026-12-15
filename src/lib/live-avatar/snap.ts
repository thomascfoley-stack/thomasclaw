import { DEPTH, lookOf, type Picture } from "./look";
import type { Outline } from "./outline";
import { distanceTo, fillOutline, soften } from "./raster";
import { traceMask } from "./trace-mask";

export type { Picture };

// Where a piece roughly is: how much of each cell of a square it covers, in
// any steady unit above 0.
export interface Hint {
  mask: ArrayLike<number>;
  side: number;
}

// The most cells along each side of the window a piece is looked for in.
const CELLS = 168;
// Colours each side of an edge is summed up by.
const TONES = 5;
const ROUNDS = 4;
const STEPS = 70;
// The same, once the piece is found and only its edge is still to be placed.
const FINE_CELLS = 360;
// How far out, in pixels of the picture, a dark line drawn around a piece is
// looked for, and how much darker than both its sides it has to be.
const LINE = 4;
const DARKER = 13;
// How much the colours count against a short, smooth edge.
const TRUST = 0.32;
const SURE = 6;
// How far apart (squared) two colours may be and still be the same one.
const ALIKE = 150;
// How much it counts for a piece to be right beside the brush stroke.
const BESIDE = 3;

interface Tone {
  at: number[];
  spread: number;
  share: number;
}

// The handful of colours a set of cells is made of.
function tonesOf(look: Float32Array, cells: number[]): Tone[] {
  const read = (cell: number, k: number) => look[cell * DEPTH + k]!;
  const gap = (cell: number, at: number[]) => {
    let sum = 0;
    for (let k = 0; k < DEPTH; k += 1) sum += (read(cell, k) - at[k]!) ** 2;
    return sum;
  };
  const take = (cell: number) =>
    Array.from({ length: DEPTH }, (_, k) => read(cell, k));
  // Start from colours far from each other, so a small patch of its own
  // colour (a tongue, a highlight) isn't averaged away.
  const centres = [take(cells[cells.length >> 1]!)];
  const least = cells.map((cell) => gap(cell, centres[0]!));
  while (centres.length < TONES) {
    let far = 0;
    least.forEach((value, i) => {
      if (value > least[far]!) far = i;
    });
    if (least[far]! < 64) break;
    const next = take(cells[far]!);
    centres.push(next);
    cells.forEach((cell, i) => {
      least[i] = Math.min(least[i]!, gap(cell, next));
    });
  }
  let tones: Tone[] = [];
  for (let round = 0; round < 6; round += 1) {
    const sums = centres.map(() => new Float64Array(DEPTH + 2));
    for (const cell of cells) {
      let best = 0;
      let bestGap = Infinity;
      centres.forEach((at, i) => {
        const value = gap(cell, at);
        if (value < bestGap) {
          bestGap = value;
          best = i;
        }
      });
      const sum = sums[best]!;
      for (let k = 0; k < DEPTH; k += 1) sum[k]! += read(cell, k);
      sum[DEPTH]! += 1;
      sum[DEPTH + 1]! += bestGap;
    }
    tones = [];
    sums.forEach((sum, i) => {
      const count = sum[DEPTH]!;
      if (count === 0) return;
      const at = Array.from({ length: DEPTH }, (_, k) => sum[k]! / count);
      centres[i] = at;
      tones.push({
        at,
        spread: Math.max(50, sum[DEPTH + 1]! / count / DEPTH),
        share: count / cells.length,
      });
    });
  }
  return tones;
}

// The cells of a stroke that slipped off what it was meant for: the lesser
// part of it, in a colour that is all over the surroundings.
function strayOf(look: Float32Array, cells: number[], usual: Tone[]) {
  const gap = (a: number[], b: ArrayLike<number>, from = 0) =>
    a.reduce((sum, value, k) => sum + (value - b[from + k]!) ** 2, 0);
  const tones = tonesOf(look, cells);
  const off = tones.map(
    ({ at, share }) =>
      share < 0.45 && usual.some((tone) => gap(at, tone.at) < ALIKE),
  );
  const lost = tones.reduce(
    (sum, { share }, t) => sum + (off[t] ? share : 0),
    0,
  );
  if (lost === 0 || lost > 0.5) return [];
  return cells.filter((cell) => {
    const far = tones.map(({ at }) => gap(at, look, cell * DEPTH));
    return off[far.indexOf(Math.min(...far))];
  });
}

// How unlike a set of colours a cell is.
function unlike(look: Float32Array, cell: number, tones: Tone[]): number {
  let least = Infinity;
  for (const { at, spread, share } of tones) {
    let gap = 0;
    for (let k = 0; k < DEPTH; k += 1)
      gap += (look[cell * DEPTH + k]! - at[k]!) ** 2;
    const cost =
      gap / (2 * spread) + 2 * Math.log(spread / 50) - Math.log(share + 0.02);
    if (cost < least) least = cost;
  }
  return least;
}

// How freely an edge may run between each cell and its neighbours: 1 across
// flat colour, next to nothing along an edge in the picture.
function holdOf(look: Float32Array, w: number, h: number) {
  const steps = new Float32Array(w * h);
  let sum = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const cell = y * w + x;
      let step = 0;
      for (let k = 0; k < DEPTH; k += 1) {
        const here = look[cell * DEPTH + k]!;
        const right = x < w - 1 ? look[(cell + 1) * DEPTH + k]! - here : 0;
        const down = y < h - 1 ? look[(cell + w) * DEPTH + k]! - here : 0;
        step += right * right + down * down;
      }
      steps[cell] = step;
      sum += step;
    }
  }
  const usual = Math.max(40, sum / steps.length);
  return steps.map((step) => 0.06 + 0.94 * Math.exp(-step / (2 * usual)));
}

// Splits the window into piece (1) and surroundings (0): the split that
// agrees best with `pull` (below 0 where a cell looks like the piece) for the
// shortest edge, run along the edges in the picture.
function split(
  inside: Float32Array,
  pull: Float32Array,
  hold: Float32Array,
  w: number,
  h: number,
  steps = STEPS,
) {
  const ahead = inside.slice();
  const px = new Float32Array(w * h);
  const py = new Float32Array(w * h);
  const rate = 0.35;
  for (let step = 0; step < steps; step += 1) {
    for (let y = 0, i = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1, i += 1) {
        const gx = x < w - 1 ? ahead[i + 1]! - ahead[i]! : 0;
        const gy = y < h - 1 ? ahead[i + w]! - ahead[i]! : 0;
        const nx = px[i]! + rate * gx;
        const ny = py[i]! + rate * gy;
        const over = Math.max(1, Math.hypot(nx, ny) / hold[i]!);
        px[i] = nx / over;
        py[i] = ny / over;
      }
    }
    for (let y = 0, i = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1, i += 1) {
        const flow =
          (x < w - 1 ? px[i]! : 0) -
          (x > 0 ? px[i - 1]! : 0) +
          (y < h - 1 ? py[i]! : 0) -
          (y > 0 ? py[i - w]! : 0);
        const next = Math.min(
          1,
          Math.max(0, inside[i]! + rate * (flow - pull[i]!)),
        );
        ahead[i] = 2 * next - inside[i]!;
        inside[i] = next;
      }
    }
  }
}

// How far every cell is from the marked ones when crossing an edge in the
// picture counts as a long way round: what lies behind a line is further off
// than it looks, even when it is the same colour.
function wayFrom(
  marked: Uint8Array,
  hold: Float32Array,
  wall: number,
  w: number,
  h: number,
) {
  const far = Float32Array.from(marked, (on) => (on ? 0 : 1e6));
  const toll = hold.map((free) => 1 + wall * (1 - free));
  const visit = (x: number, y: number, by: 1 | -1) => {
    const i = y * w + x;
    let least = far[i]!;
    const from = (nx: number, ny: number, length: number) => {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
      least = Math.min(least, far[ny * w + nx]! + toll[i]! * length);
    };
    from(x - by, y, 1);
    from(x, y - by, 1);
    from(x - by, y - by, Math.SQRT2);
    from(x + by, y - by, Math.SQRT2);
    far[i] = least;
  };
  for (let round = 0; round < 4; round += 1) {
    for (let y = 0; y < h; y += 1)
      for (let x = 0; x < w; x += 1) visit(x, y, 1);
    for (let y = h - 1; y >= 0; y -= 1)
      for (let x = w - 1; x >= 0; x -= 1) visit(x, y, -1);
  }
  return far;
}

// The lowest (or highest) of each cell and its neighbours up to `reach` away
// along rows and columns.
function spreadOf(
  map: Float32Array,
  w: number,
  h: number,
  reach: number,
  pick: (a: number, b: number) => number,
) {
  const run = (from: Float32Array, stride: number, along: number) =>
    from.map((value, i) => {
      const at = Math.floor(i / stride) % along;
      let best = value;
      const first = Math.max(0, at - reach);
      const last = Math.min(along - 1, at + reach);
      for (let k = first; k <= last; k += 1)
        best = pick(best, from[i + (k - at) * stride]!);
      return best;
    });
  return run(run(map, 1, w), w, h);
}

// Takes in the dark line drawn around a piece, as cartoons have: left out, it
// would stay behind when the piece moves.
function takeLine(
  inside: Float32Array,
  look: Float32Array,
  w: number,
  h: number,
  step: number,
) {
  const reach = Math.max(1, Math.round(LINE / step));
  const light = Float32Array.from(inside, (_, i) => look[i * DEPTH]!);
  const closed = spreadOf(
    spreadOf(light, w, h, reach, Math.max),
    w,
    h,
    reach,
    Math.min,
  );
  const far = distanceTo((i) => inside[i]! > 0.5, w, h);
  const line = (i: number) =>
    inside[i]! <= 0.5 &&
    far[i]! <= 2 * reach &&
    closed[i]! - light[i]! > DARKER;
  for (const patch of patchesOf(line, w, h)) {
    if (patch.some((i) => far[i]! < 1.5)) for (const i of patch) inside[i] = 1;
  }
}

// An outline that stops at the inner side of the line drawn around a piece,
// with that line taken in. Dark things that only touch it here and there, like
// the eyes behind a nose, aren't its line, so then it stays as it is.
export function withLine(
  picture: Picture,
  outline: Outline,
  front: Hint | null,
): Outline {
  const { side } = picture;
  const inside = fillOutline(outline, side);
  const before = distanceTo((i) => inside[i]! > 0.5, side, side);
  takeLine(inside, lookOf(picture, 0, 0, side, side, 1), side, side, 1);
  let rim = 0;
  let taken = 0;
  for (let i = 0; i < inside.length; i += 1) {
    const x = i % side;
    const y = (i - x) / side;
    if (front) {
      const scale = front.side / side;
      const at = Math.floor(y * scale) * front.side + Math.floor(x * scale);
      if (front.mask[at]) inside[i] = 0;
    }
    if (before[i]! < 0.5 || before[i]! > 1.5) continue;
    rim += 1;
    if (inside[i]! > 0.5) taken += 1;
  }
  if (taken < 0.5 * rim) return outline;
  return (
    traceMask(
      inside.map((part) => part * 255),
      side,
    ) ?? outline
  );
}

// The connected patches of cells that pass a test.
function patchesOf(test: (cell: number) => boolean, w: number, h: number) {
  const seen = new Uint8Array(w * h);
  const patches: number[][] = [];
  for (let start = 0; start < w * h; start += 1) {
    if (seen[start] || !test(start)) continue;
    const patch = [start];
    seen[start] = 1;
    for (const cell of patch) {
      const x = cell % w;
      const beside = [
        x > 0 ? cell - 1 : -1,
        x < w - 1 ? cell + 1 : -1,
        cell - w,
        cell + w,
      ];
      for (const next of beside) {
        if (next < 0 || next >= w * h || seen[next] || !test(next)) continue;
        seen[next] = 1;
        patch.push(next);
      }
    }
    patches.push(patch);
  }
  return patches;
}

export interface Snapped {
  outline: Outline;
  // How closely it agrees with the hint, 0 to 1: the part of the two
  // together that they share.
  match: number;
  // How much of what the hint covers was left out although it doesn't look
  // like the surroundings either, 0 to 1. High when part of the piece was
  // missed.
  missed: number;
}

// Finds the real edge of a piece of a picture from a rough idea of where it
// is: what separates it from its surroundings by colour, along the strongest
// edges nearby. Null when nothing there stands out.
//
// `fit` takes the hint as the piece's rough place and size, as an oval drawn
// around an eye. `brush` takes it as a stroke inside the piece, which may
// reach `reach` (a fraction of the picture) further out on every side; a
// `plain` piece has nothing of the colours around it in it, as an eye may. What
// other pieces lie in front of it, marked on `front` like the hint, is neither
// the piece nor its surroundings.
export function snapToEdges(
  picture: Picture,
  hint: Hint,
  how: { kind: "fit" } | { kind: "brush"; reach: number; plain?: boolean },
  front: ArrayLike<number> | null = null,
): Snapped | null {
  const { mask } = hint;
  let left = hint.side;
  let top = hint.side;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < hint.side; y += 1) {
    for (let x = 0; x < hint.side; x += 1) {
      if (!mask[y * hint.side + x]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) return null;

  const scale = picture.side / hint.side;
  const wide = (right - left + 1) * scale;
  const tall = (bottom - top + 1) * scale;
  const small = Math.min(wide, tall);
  // How far out the piece may turn out to reach, and the ring of
  // surroundings past that.
  const reach =
    how.kind === "brush"
      ? how.reach * picture.side
      : Math.max(3, 0.22 * small + 0.06 * Math.max(wide, tall));
  const margin = reach + (how.kind === "fit" ? Math.max(5, 0.3 * small) : 4);
  const step = Math.max(1, (Math.max(wide, tall) + 2 * margin) / CELLS);
  const x0 = Math.floor(left * scale - margin);
  const y0 = Math.floor(top * scale - margin);
  const w = Math.ceil((wide + 2 * margin + 1) / step);
  const h = Math.ceil((tall + 2 * margin + 1) / step);
  const count = w * h;

  const look = lookOf(picture, x0, y0, w, h, step);
  const onPicture = new Uint8Array(count);
  const marked = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    const x = x0 + ((i % w) + 0.5) * step;
    const y = y0 + (Math.floor(i / w) + 0.5) * step;
    if (x < 0 || y < 0 || x >= picture.side || y >= picture.side) continue;
    const at = Math.floor(y / scale) * hint.side + Math.floor(x / scale);
    if (front?.[at]) continue;
    onPicture[i] = 1;
    if (mask[at]) marked[i] = 1;
  }
  const away = distanceTo((i) => marked[i] === 1, w, h);
  const limit = reach / step;
  const cells = Array.from({ length: count }, (_, i) => i).filter(
    (i) => onPicture[i],
  );
  const within = cells.filter((i) => marked[i]);
  const ring = cells.filter((i) => away[i]! > limit);
  if (within.length < 9) return null;

  const plain = ring.length > 8 ? tonesOf(look, ring) : [];
  const usual = plain.filter(({ share }) => share > 0.2);

  const hold = holdOf(look, w, h);
  if (front) {
    // Where a piece meets one that covers it, its edge comes for free.
    const open = distanceTo((i) => !onPicture[i], w, h);
    open.forEach((far, i) => {
      if (far < 1.5) hold[i] = 0.02;
    });
  }
  // A stroke may stray over the edge, so only its middle is certain.
  const brushed = distanceTo((i) => !marked[i], w, h);
  const deepest = within.reduce((most, i) => Math.max(most, brushed[i]!), 0);
  const core = Uint8Array.from(marked, (on, i) =>
    on && brushed[i]! > 0.45 * deepest ? 1 : 0,
  );
  if (how.kind === "brush" && how.plain) {
    const sure = within.filter((i) => core[i]);
    for (const i of strayOf(look, sure, usual)) core[i] = 0;
  }
  const way = wayFrom(core, hold, 1.2 * limit, w, h);

  // What each side looks like to start with. Around a rough shape that is the
  // ring outside it, and whatever inside is unlike that ring. Under a brush
  // it is what was brushed, and whatever nearby is unlike that.
  let piece: Tone[];
  let around: Tone[];
  const stands = (from: number[], tones: Tone[]) => {
    const far = from.map((i) => unlike(look, i, tones));
    const sorted = [...far].sort((a, b) => a - b);
    const most = sorted[Math.floor(sorted.length * 0.95)]!;
    const cut = Math.max(5, Math.min(14, most * 0.4));
    return from.filter((_, i) => far[i]! > cut);
  };
  if (how.kind === "fit") {
    if (ring.length < 9) return null;
    around = plain;
    const odd = stands(within, around);
    if (odd.length < Math.max(6, within.length * 0.06)) return null;
    piece = tonesOf(look, odd);
  } else {
    piece = tonesOf(
      look,
      within.filter((i) => core[i]),
    );
    const rest = cells.filter((i) => !marked[i]);
    const odd = new Set(stands(rest, piece));
    const other = rest.filter((i) => odd.has(i) || way[i]! > 2 * limit);
    if (other.length < 9) return null;
    around = tonesOf(look, other);
  }

  const inside = Float32Array.from(marked);
  const pull = new Float32Array(count);
  for (let round = 0; round < ROUNDS; round += 1) {
    for (let i = 0; i < count; i += 1) {
      const out = away[i]! / limit;
      if (!onPicture[i] || out > 1) {
        pull[i] = SURE;
        continue;
      }
      if (how.kind === "brush" && core[i]) {
        pull[i] = -SURE;
        continue;
      }
      const lean = unlike(look, i, piece) - unlike(look, i, around);
      // The further from where the piece was said to be, the surer its
      // colours have to be. What is right by the middle of a stroke, with no
      // edge in between, belongs to it unless it looks like something else.
      const doubt =
        how.kind === "brush"
          ? Math.min(5, 1.3 * (way[i]! / limit) ** 2) -
            BESIDE * Math.max(0, 1 - way[i]! / (0.6 * limit))
          : marked[i]
            ? -0.2
            : out;
      pull[i] = TRUST * Math.min(SURE, Math.max(-SURE, lean) + doubt);
    }
    split(inside, pull, hold, w, h);
    if (round === ROUNDS - 1) break;
    const now = cells.filter((i) => inside[i]! > 0.5);
    const rest = cells.filter((i) => inside[i]! <= 0.5);
    if (now.length < 6 || rest.length < 6) break;
    piece = tonesOf(look, now);
    around = tonesOf(look, rest);
  }

  // Keep the patches the hint was about, and fill the holes in them that are
  // part of the piece: a highlight in an eye, teeth in a mouth.
  const patches = patchesOf((i) => inside[i]! > 0.5, w, h)
    .map((patch) => ({
      patch,
      shared: patch.filter((i) => marked[i]).length,
    }))
    .sort((a, b) => b.shared - a.shared);
  const main = patches[0];
  if (!main?.shared) return null;
  let area = 0;
  let shared = 0;
  for (const { patch, shared: common } of patches) {
    const keep =
      how.kind === "brush"
        ? common > 0
        : common >= 0.2 * main.shared && common >= 0.5 * patch.length;
    if (!keep) for (const i of patch) inside[i] = 0;
    else {
      area += patch.length;
      shared += common;
    }
  }
  const hole = how.kind === "fit" ? 0.35 : 0.02;
  for (const patch of patchesOf((i) => inside[i]! <= 0.5, w, h)) {
    const open = patch.some((i) => {
      const x = i % w;
      return x === 0 || x === w - 1 || i < w || i >= count - w;
    });
    if (!open && patch.length < hole * area)
      for (const i of patch) inside[i] = 1;
  }
  // A shape that has little to do with the hint found something else.
  if (
    how.kind === "fit" &&
    (shared < 0.5 * area || area < 0.12 * within.length)
  )
    return null;

  const match = shared / (area + within.length - shared);
  const clear = distanceTo((i) => inside[i]! > 0.5, w, h);
  const missed =
    within.filter((i) => clear[i]! > 1.5 && unlike(look, i, usual) > 9).length /
    within.length;

  // Once more with smaller cells, for the edge alone.
  const fine = Math.max(1, (Math.max(w, h) * step) / FINE_CELLS);
  const edge = { inside, look, w, h, step };
  if (fine < step * 0.8) {
    edge.step = fine;
    edge.w = Math.ceil((w * step) / fine);
    edge.h = Math.ceil((h * step) / fine);
    edge.look = lookOf(picture, x0, y0, edge.w, edge.h, fine);
    edge.inside = new Float32Array(edge.w * edge.h);
    const inner = distanceTo((i) => inside[i]! <= 0.5, w, h);
    const outer = distanceTo((i) => inside[i]! > 0.5, w, h);
    const pulls = edge.inside.map((_, i) => {
      const col = Math.min(w - 1, (((i % edge.w) + 0.5) * fine) / step);
      const row = Math.min(
        h - 1,
        ((Math.floor(i / edge.w) + 0.5) * fine) / step,
      );
      const cell = Math.floor(row) * w + Math.floor(col);
      edge.inside[i] = inside[cell]! > 0.5 ? 1 : 0;
      if (!onPicture[cell] || outer[cell]! > 2.5) return SURE;
      if (inner[cell]! > 2.5) return -SURE;
      const lean = unlike(edge.look, i, piece) - unlike(edge.look, i, around);
      return TRUST * Math.min(SURE, Math.max(-SURE, lean));
    });
    const free = holdOf(edge.look, edge.w, edge.h);
    split(edge.inside, pulls, free, edge.w, edge.h, 50);
  }
  takeLine(edge.inside, edge.look, edge.w, edge.h, edge.step);

  const side = Math.max(edge.w, edge.h) + 2;
  const sheet = new Float32Array(side * side);
  for (let i = 0; i < edge.inside.length; i += 1) {
    const x = i % edge.w;
    sheet[((i - x) / edge.w + 1) * side + x + 1] = edge.inside[i]! * 255;
  }
  // The edge of the split is as jagged as the cells; a light blur rounds it.
  const outline = traceMask(soften(sheet, side, side, 1), side);
  if (!outline) return null;
  const place = (value: number, start: number) =>
    Math.min(
      1,
      Math.max(0, (start + (value * side - 1) * edge.step) / picture.side),
    );
  return {
    outline: outline.map((points) =>
      points.map((value, i) => place(value, i % 2 === 0 ? x0 : y0)),
    ),
    match,
    missed,
  };
}
