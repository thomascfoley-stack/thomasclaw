import {
  boxOf,
  hullOf,
  plugged,
  type Outline,
} from "~/lib/live-avatar/outline";
import { traceMask } from "~/lib/live-avatar/trace-mask";
import {
  runNet,
  CELLS,
  COARSE,
  LAYERS,
  LOOK,
  type Answer,
  type Net,
} from "./drawing-net";

// A picture as a canvas gives it: red, green, blue and how solid, 0 to 255.
export interface Pixels {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

interface Oval {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}
// A part that was found: its box and edge in fractions of the picture, and
// how sure that is, 0 to 1.
export interface FoundPart extends Oval {
  outline: Outline;
  sure: number;
}
export interface DrawnFace {
  // How sure it is that this is a face with every part where it is marked and
  // none left out, 0 to 1.
  sure: number;
  head: Oval;
  eyes: FoundPart[];
  mouth: FoundPart | null;
  nose: FoundPart | null;
  ears: FoundPart[];
  hair: FoundPart[];
  hands: FoundPart[];
}

// The square of the picture the net looks at: its middle and side in pixels,
// and how far it is turned.
interface View {
  x: number;
  y: number;
  side: number;
  turn: number;
}

// How much of the view a head should fill, ears and hair included: nearly all
// of it, or less when it isn't clear like that.
const FILLS = [0.97, 0.78];
// Hands are beside the head, so for them it fills less.
const WIDE = 0.62;
// What counts as being part of something.
const PART = 0.45;
// Where the edge of a part runs.
const EDGE = { eye: 0.6, other: 0.48 };
// A part less sure than this is left out: a wrong mark is worse than none.
const SURE = { mouth: 0.7, nose: 0.65, ear: 0.65, hair: 0.7, hand: 0.78 };
// A head this sure is worth a closer look.
const MAYBE = 0.22;
// A head leaning less than this (radians) is read as it is.
const LEAN = 0.14;
const MOST_LOOKS = 3;
// After so many looks at a picture no new place in it is tried.
const MANY = 10;
// With an answer this sure nothing else is tried.
const ENOUGH = 0.8;

type Plane = { data: Float32Array; width: number; height: number };

// The picture on a plain ground, and halved again and again, so that a view
// of any size can be taken without missing pixels.
function planesOf({ data, width, height }: Pixels): Plane[] {
  let solid = 0;
  let light = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]! / 255;
    solid += a;
    light += a * (0.3 * data[i]! + 0.59 * data[i + 1]! + 0.11 * data[i + 2]!);
  }
  // Light drawings without a background would be lost on white.
  const ground = solid > 0 && light / solid > 205 ? 110 : 255;
  const first = new Float32Array(width * height * 3);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
    const a = data[i + 3]! / 255;
    for (let k = 0; k < 3; k += 1)
      first[j + k] = (data[i + k]! * a + ground * (1 - a)) / 127.5 - 1;
  }
  const planes: Plane[] = [{ data: first, width, height }];
  for (let at = planes[0]!; Math.min(at.width, at.height) > 96; ) {
    const w = at.width >> 1;
    const h = at.height >> 1;
    const half = new Float32Array(w * h * 3);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const from = (2 * y * at.width + 2 * x) * 3;
        const under = from + at.width * 3;
        for (let k = 0; k < 3; k += 1)
          half[(y * w + x) * 3 + k] =
            (at.data[from + k]! +
              at.data[from + 3 + k]! +
              at.data[under + k]! +
              at.data[under + 3 + k]!) /
            4;
      }
    }
    at = { data: half, width: w, height: h };
    planes.push(at);
  }
  return planes;
}

// What the net sees of a view: three layers of LOOK * LOOK. Past the edge of
// the picture its outermost pixels go on.
function take(planes: Plane[], view: View): Float32Array {
  const step = view.side / LOOK;
  const level = Math.min(
    planes.length - 1,
    Math.max(0, Math.floor(Math.log2(step) + 0.2)),
  );
  const { data, width, height } = planes[level]!;
  const size = planes[0]!.width / width;
  const tall = planes[0]!.height / height;
  const cos = Math.cos(view.turn) * step;
  const sin = Math.sin(view.turn) * step;
  const out = new Float32Array(3 * LOOK * LOOK);
  // Two by two spots per pixel when those are still far apart.
  const spots = step / size > 1.15 ? [-0.25, 0.25] : [0];
  const weight = 1 / spots.length ** 2;
  for (let v = 0, i = 0; v < LOOK; v += 1) {
    for (let u = 0; u < LOOK; u += 1, i += 1) {
      for (const dv of spots) {
        for (const du of spots) {
          const a = u + 0.5 + du - LOOK / 2;
          const b = v + 0.5 + dv - LOOK / 2;
          const x = Math.min(
            width - 1,
            Math.max(0, (view.x + a * cos - b * sin) / size - 0.5),
          );
          const y = Math.min(
            height - 1,
            Math.max(0, (view.y + a * sin + b * cos) / tall - 0.5),
          );
          const x0 = Math.min(width - 2, Math.floor(x));
          const y0 = Math.min(height - 2, Math.floor(y));
          const fx = x - x0;
          const fy = y - y0;
          const at = (y0 * width + x0) * 3;
          const under = at + width * 3;
          for (let k = 0; k < 3; k += 1) {
            const top = data[at + k]! * (1 - fx) + data[at + 3 + k]! * fx;
            const low = data[under + k]! * (1 - fx) + data[under + 3 + k]! * fx;
            out[k * LOOK * LOOK + i]! += weight * (top * (1 - fy) + low * fy);
          }
        }
      }
    }
  }
  return out;
}

const flip = (map: Float32Array, side: number) => {
  const out = new Float32Array(map.length);
  for (let i = 0; i < map.length; i += side)
    for (let j = 0; j < side; j += 1) out[i + j] = map[i + side - 1 - j]!;
  return out;
};

// Nothing is past the edges of the picture, whatever the net makes of the
// pixels that go on there.
function onPicture(answer: Answer, view: View, width: number, height: number) {
  const step = view.side / CELLS;
  const cos = Math.cos(view.turn) * step;
  const sin = Math.sin(view.turn) * step;
  const n = CELLS * CELLS;
  for (let i = 0; i < n; i += 1) {
    const a = (i % CELLS) + 0.5 - CELLS / 2;
    const b = Math.floor(i / CELLS) + 0.5 - CELLS / 2;
    const x = view.x + a * cos - b * sin;
    const y = view.y + a * sin + b * cos;
    if (x >= 0 && y >= 0 && x <= width && y <= height) continue;
    for (let at = i; at < answer.parts.length; at += n) answer.parts[at] = 0;
  }
  return answer;
}

// The answer for a mirror image, turned back.
function turnedBack({ parts, heads, face }: Answer): Answer {
  const back = flip(heads, COARSE);
  const n = COARSE * COARSE;
  // Left and right change places.
  const [left, right] = [back.slice(n, 2 * n), back.slice(3 * n, 4 * n)];
  back.set(right, n);
  back.set(left, 3 * n);
  return { parts: flip(parts, CELLS), heads: back, face };
}

const meanOf = (one: Float32Array, two: Float32Array) =>
  one.map((value, i) => (value + two[i]!) / 2);

// Two answers for the same view averaged: where they disagree, the net was
// guessing.
const together = (one: Answer, two: Answer): Answer => ({
  parts: meanOf(one.parts, two.parts),
  heads: meanOf(one.heads, two.heads),
  face: (one.face + two.face) / 2,
});

interface Head extends Oval {
  sure: number;
}

// The heads in a view, in fractions of it, the surest first.
function headsOf({ heads }: Answer, least: number): Head[] {
  const n = COARSE * COARSE;
  const found: Head[] = [];
  for (let i = 0; i < n; i += 1) {
    const sure = heads[i]!;
    if (sure < least) continue;
    const x = i % COARSE;
    const y = (i - x) / COARSE;
    let top = true;
    // The box as the cells around the middle see it together.
    const sum = [0, 0, 0, 0, 0];
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const [u, v] = [x + dx, y + dy];
        if (u < 0 || v < 0 || u >= COARSE || v >= COARSE) continue;
        const j = v * COARSE + u;
        if (heads[j]! > sure) top = false;
        if (heads[j]! < 0.5 * sure) continue;
        const [cu, cv] = [(u + 0.5) / COARSE, (v + 0.5) / COARSE];
        sum[0]! += heads[j]! * (cu - heads[n + j]!);
        sum[1]! += heads[j]! * (cv - heads[2 * n + j]!);
        sum[2]! += heads[j]! * (cu + heads[3 * n + j]!);
        sum[3]! += heads[j]! * (cv + heads[4 * n + j]!);
        sum[4]! += heads[j]!;
      }
    }
    if (!top) continue;
    const [x0, y0, x1, y1] = sum
      .slice(0, 4)
      .map((value) => value / sum[4]!) as [number, number, number, number];
    if (x1 - x0 < 0.03 || y1 - y0 < 0.03) continue;
    found.push({
      cx: (x0 + x1) / 2,
      cy: (y0 + y1) / 2,
      rx: (x1 - x0) / 2,
      ry: (y1 - y0) / 2,
      sure,
    });
  }
  return found.sort((a, b) => b.sure - a.sure);
}

interface Patch {
  cells: number[];
  mass: number;
  x: number;
  y: number;
}

// The connected patches of one layer.
function patchesOf(layer: Float32Array, least: number): Patch[] {
  const seen = new Uint8Array(layer.length);
  const patches: Patch[] = [];
  for (let start = 0; start < layer.length; start += 1) {
    if (seen[start] || layer[start]! < least) continue;
    seen[start] = 1;
    const cells = [start];
    let mass = 0;
    let sx = 0;
    let sy = 0;
    // Grows while it is gone through.
    for (const cell of cells) {
      const x = cell % CELLS;
      const y = (cell - x) / CELLS;
      const value = layer[cell]!;
      mass += value;
      sx += value * (x + 0.5);
      sy += value * (y + 0.5);
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const [u, v] = [x + dx, y + dy];
          if (u < 0 || v < 0 || u >= CELLS || v >= CELLS) continue;
          const next = v * CELLS + u;
          if (seen[next] || layer[next]! < least) continue;
          seen[next] = 1;
          cells.push(next);
        }
      }
    }
    patches.push({ cells, mass, x: sx / mass, y: sy / mass });
  }
  return patches.sort((a, b) => b.mass - a.mass);
}

// The shape some cells of a layer make, in fractions of the view.
function shapeOf(
  layer: Float32Array,
  cells: number[],
  edge = EDGE.other,
): FoundPart | null {
  const mask = new Float32Array(CELLS * CELLS);
  // Around the cells the layer itself says how far the part goes.
  const own = new Uint8Array(CELLS * CELLS);
  let mass = 0;
  let most = 0;
  for (const cell of cells) {
    own[cell] = 1;
    mass += layer[cell]!;
    most = Math.max(most, layer[cell]!);
  }
  for (const cell of cells) {
    const x = cell % CELLS;
    const y = (cell - x) / CELLS;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const [u, v] = [x + dx, y + dy];
        if (u < 0 || v < 0 || u >= CELLS || v >= CELLS) continue;
        const next = v * CELLS + u;
        if (own[next] || layer[next]! < PART) mask[next] = layer[next]!;
      }
    }
  }
  // A faint line never gets as far as the usual edge.
  const half = 127.5 / Math.min(edge, 0.75 * most);
  const traced = traceMask(
    mask.map((value) => Math.min(255, value * half)),
    CELLS,
  );
  if (!traced) return null;
  const solid = plugged(traced);
  // Small dents in an eye are lashes or glints.
  const { hull, filled } = hullOf(solid);
  const outline = edge === EDGE.eye && filled > 0.9 ? hull : solid;
  const { x0, y0, x1, y1 } = boxOf(outline);
  return {
    cx: (x0 + x1) / 2,
    cy: (y0 + y1) / 2,
    rx: (x1 - x0) / 2,
    ry: (y1 - y0) / 2,
    outline,
    sure: mass / cells.length,
  };
}

// The spots that look like the middle of an eye, the surest first.
function middlesOf(layer: Float32Array) {
  const found: { x: number; y: number; sure: number }[] = [];
  for (let i = 0; i < layer.length; i += 1) {
    const sure = layer[i]!;
    if (sure < 0.12) continue;
    const x = i % CELLS;
    const y = (i - x) / CELLS;
    let top = true;
    let sum = 0;
    let sx = 0;
    let sy = 0;
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        const [u, v] = [x + dx, y + dy];
        if (u < 0 || v < 0 || u >= CELLS || v >= CELLS) continue;
        const value = layer[v * CELLS + u]!;
        if (value > sure || (value === sure && v * CELLS + u < i)) top = false;
        if (Math.abs(dx) < 2 && Math.abs(dy) < 2) {
          sum += value;
          sx += value * (u + 0.5);
          sy += value * (v + 0.5);
        }
      }
    }
    if (top) found.push({ x: sx / sum, y: sy / sum, sure });
  }
  return found.sort((a, b) => b.sure - a.sure);
}

interface Reading {
  head: Head;
  eyes: FoundPart[];
  mouth: FoundPart | null;
  nose: FoundPart | null;
  ears: FoundPart[];
  hair: FoundPart[];
  hands: FoundPart[];
  face: number;
}

const layerOf = ({ parts }: Answer, name: keyof typeof LAYERS) =>
  parts.subarray(
    LAYERS[name] * CELLS * CELLS,
    (LAYERS[name] + 1) * CELLS * CELLS,
  );

// The eyes of a head: the cells of the eye layer, shared out among the spots
// that look like the middle of an eye.
function eyesOf(answer: Answer, head: Head) {
  const layer = layerOf(answer, "eye");
  const within = (x: number, y: number) =>
    Math.abs(x / CELLS - head.cx) < head.rx * 1.1 &&
    Math.abs(y / CELLS - head.cy) < head.ry * 1.1;
  const middles = middlesOf(layerOf(answer, "eyeMiddle"))
    .filter(({ x, y }) => within(x, y))
    .slice(0, 8);
  const groups = new Map<number, number[]>();
  const give = (to: number, cells: number[]) => {
    const group = groups.get(to);
    if (group) group.push(...cells);
    else groups.set(to, [...cells]);
  };
  patchesOf(layer, PART).forEach((patch, p) => {
    if (!within(patch.x, patch.y)) return;
    const radius = Math.sqrt(patch.cells.length / Math.PI);
    const near = patch.cells.length;
    const inside = middles
      .map((middle, m) => ({ ...middle, m }))
      .filter(({ x, y }) => {
        const reach = Math.max(1.5, 0.35 * radius);
        return patch.cells.some((cell) => {
          const u = (cell % CELLS) + 0.5;
          const v = Math.floor(cell / CELLS) + 0.5;
          return Math.abs(u - x) <= reach && Math.abs(v - y) <= reach;
        });
      });
    // Two middles close together are one eye seen twice.
    const apart = inside.filter(
      (one, i) =>
        one.sure > 0.35 * inside[0]!.sure &&
        inside
          .slice(0, i)
          .every(
            (other) =>
              Math.hypot(one.x - other.x, one.y - other.y) > 0.8 * radius,
          ),
    );
    if (apart.length < 2 || near < 8) {
      give(inside[0]?.m ?? 100 + p, patch.cells);
      return;
    }
    const shares = apart.map(() => [] as number[]);
    for (const cell of patch.cells) {
      const u = (cell % CELLS) + 0.5;
      const v = Math.floor(cell / CELLS) + 0.5;
      let best = 0;
      apart.forEach(({ x, y }, i) => {
        if (
          Math.hypot(u - x, v - y) <
          Math.hypot(u - apart[best]!.x, v - apart[best]!.y)
        )
          best = i;
      });
      shares[best]!.push(cell);
    }
    shares.forEach((cells, i) => cells.length > 0 && give(apart[i]!.m, cells));
  });
  const eyes = [...groups].flatMap(([m, cells]) => {
    const shape = shapeOf(layer, cells, EDGE.eye);
    const middle = middles[m]?.sure ?? 0;
    return shape
      ? [
          {
            ...shape,
            sure: shape.sure * (0.4 + 0.6 * Math.min(1, middle / 0.6)),
            mass: cells.length,
          },
        ]
      : [];
  });
  eyes.sort((a, b) => b.sure - a.sure);
  // The pair that goes together best, or a single one.
  const wide = 2 * head.rx;
  let best: typeof eyes = eyes.slice(0, 1);
  let most = (best[0]?.sure ?? 0) * 0.62;
  eyes.forEach((a, i) => {
    for (const b of eyes.slice(i + 1)) {
      const across = Math.abs(a.cx - b.cx) / wide;
      const down = Math.abs(a.cy - b.cy) / wide;
      const apart = Math.hypot(across, down);
      const sizes = Math.abs(Math.log((a.rx * a.ry) / (b.rx * b.ry)));
      const score =
        Math.sqrt(a.sure * b.sure) *
        Math.exp(-0.5 * Math.max(0, sizes - 0.6) ** 2) *
        Math.exp(-4 * Math.max(0, down / Math.max(0.02, apart) - 0.45) ** 2) *
        (apart > 0.08 && apart < 0.95 ? 1 : 0.4);
      if (score > most) {
        most = score;
        best = [a, b];
      }
    }
  });
  return best.sort((a, b) => a.cx - b.cx);
}

// The most a layer says anywhere within a head.
function mostOf(layer: Float32Array, { cx, cy, rx, ry }: Oval) {
  let most = 0;
  for (let i = 0; i < layer.length; i += 1) {
    const x = ((i % CELLS) + 0.5) / CELLS;
    const y = (Math.floor(i / CELLS) + 0.5) / CELLS;
    if (Math.hypot((x - cx) / rx, (y - cy) / ry) < 1)
      most = Math.max(most, layer[i]!);
  }
  return most;
}

const CENTRE: Head = {
  cx: 0.5,
  cy: 0.5,
  rx: WIDE / 2,
  ry: WIDE / 2,
  sure: 0,
};

// The head a view was taken for: the one in its middle.
function middleHead(answer: Answer) {
  let best: Head | null = null;
  let most = 0;
  for (const head of headsOf(answer, 0.1)) {
    const score =
      head.sure * Math.exp(-((head.cx - 0.5) ** 2 + (head.cy - 0.5) ** 2) * 12);
    if (score > most) [best, most] = [head, score];
  }
  return best;
}

// Reads the parts of one head out of an answer.
function read(answer: Answer, head: Head): Reading {
  const eyes = eyesOf(answer, head);
  const within = ({ x, y }: Patch) =>
    Math.abs(x / CELLS - head.cx) < head.rx * 1.05 &&
    Math.abs(y / CELLS - head.cy) < head.ry * 1.05;
  const largest = (name: "mouth" | "nose", join: number) => {
    const layer = layerOf(answer, name);
    const patches = patchesOf(layer, PART).filter(within);
    const main = patches[0];
    if (!main) return null;
    // Teeth, a tongue or a gap in the line may part a mouth in two.
    const cells = patches
      .filter(
        (patch) =>
          patch === main ||
          (patch.mass > 0.2 * main.mass &&
            Math.hypot(patch.x - main.x, patch.y - main.y) <
              join * Math.sqrt(main.cells.length)),
      )
      .flatMap((patch) => patch.cells);
    const shape = shapeOf(layer, cells);
    return shape && shape.sure >= SURE[name] ? shape : null;
  };
  const several = (
    name: "ear" | "hair" | "hand",
    most: number,
    least: number,
  ) => {
    const layer = layerOf(answer, name);
    return patchesOf(layer, 0.5)
      .filter(
        (patch) =>
          patch.cells.length > least * head.rx * head.ry * CELLS * CELLS,
      )
      .slice(0, most)
      .flatMap((patch) => shapeOf(layer, patch.cells) ?? [])
      .filter((shape) => shape.sure >= SURE[name]);
  };
  return {
    head,
    eyes,
    mouth: largest("mouth", 2),
    nose: largest("nose", 1),
    ears: several("ear", 2, 0.04),
    hair: several("hair", 1, 0.15),
    hands: several("hand", 2, 0.04),
    face: answer.face,
  };
}

// From fractions of a view to fractions of the picture.
function placed(
  part: FoundPart,
  view: View,
  width: number,
  height: number,
): FoundPart {
  const cos = Math.cos(view.turn) * view.side;
  const sin = Math.sin(view.turn) * view.side;
  const outline = part.outline.map((ring) => {
    const out: number[] = [];
    for (let i = 0; i + 1 < ring.length; i += 2) {
      const a = ring[i]! - 0.5;
      const b = ring[i + 1]! - 0.5;
      out.push(
        (view.x + a * cos - b * sin) / width,
        (view.y + a * sin + b * cos) / height,
      );
    }
    return out;
  });
  const { x0, y0, x1, y1 } = boxOf(outline);
  return {
    cx: (x0 + x1) / 2,
    cy: (y0 + y1) / 2,
    rx: (x1 - x0) / 2,
    ry: (y1 - y0) / 2,
    outline,
    sure: part.sure,
  };
}

function headPlaced(
  head: Head,
  view: View,
  width: number,
  height: number,
): Oval {
  const a = (head.cx - 0.5) * view.side;
  const b = (head.cy - 0.5) * view.side;
  const cos = Math.cos(view.turn);
  const sin = Math.sin(view.turn);
  const rx = Math.hypot(head.rx * cos, head.ry * sin) * view.side;
  const ry = Math.hypot(head.rx * sin, head.ry * cos) * view.side;
  return {
    cx: (view.x + a * cos - b * sin) / width,
    cy: (view.y + a * sin + b * cos) / height,
    rx: rx / width,
    ry: ry / height,
  };
}

// The view in which a head of a former one is upright and fills its place.
function closer(view: View, head: Oval, turn: number, fill: number): View {
  const a = (head.cx - 0.5) * view.side;
  const b = (head.cy - 0.5) * view.side;
  const cos = Math.cos(view.turn);
  const sin = Math.sin(view.turn);
  return {
    x: view.x + a * cos - b * sin,
    y: view.y + a * sin + b * cos,
    side: (2 * Math.max(head.rx, head.ry) * view.side) / fill,
    turn: view.turn + turn,
  };
}

const leanOf = (eyes: Oval[]) => {
  const [a, b] = eyes;
  if (!a || !b || b.cx - a.cx < 0.02) return 0;
  return Math.atan2(b.cy - a.cy, b.cx - a.cx);
};

// How much two ovals share, going by the boxes around them: 0 to 1. That
// neither of two looks shows a part is agreeing too.
function agreed(a: Oval | null, b: Oval | null) {
  if (!a || !b) return a === b ? 1 : 0;
  const side = (from: number, r: number, other: number, s: number) =>
    Math.max(0, Math.min(from + r, other + s) - Math.max(from - r, other - s));
  const both = side(a.cx, a.rx, b.cx, b.rx) * side(a.cy, a.ry, b.cy, b.ry);
  return both / (4 * a.rx * a.ry + 4 * b.rx * b.ry - both);
}

// What tells whether a reading is right, each from about -5 to 5: what it was
// read from, and how well the two looks behind that agree.
function cluesOf(
  { head, eyes, mouth, nose, face }: Reading,
  [one, two]: [Reading, Reading],
  faint: number,
  again: boolean,
): number[] {
  const far = (value: number) =>
    Math.log(Math.max(0.003, value) / Math.max(0.003, 1 - value));
  const [a, b = a] = eyes;
  if (!a || !b) return [];
  const wide = 2 * head.rx;
  const size = (oval: Oval) =>
    Math.log((oval.rx * oval.ry) / (head.rx * head.ry));
  return [
    far(Math.min(a.sure, b.sure)),
    far(Math.max(a.sure, b.sure)),
    far(face),
    far(head.sure),
    eyes.length === 1 ? 1 : 0,
    Math.abs(a.cx - b.cx) / wide,
    Math.abs(size(a) - size(b)),
    Math.abs(a.cx + b.cx - 2 * head.cx) / wide,
    again ? 1 : 0,
    one.eyes.length === two.eyes.length
      ? Math.min(...one.eyes.map((eye, e) => agreed(eye, two.eyes[e]!)), 1)
      : 0,
    Math.min(size(a), size(b)),
    mouth ? far(mouth.sure) : 0,
    mouth ? 0 : 1,
    mouth ? 0 : far(faint),
    agreed(one.mouth, two.mouth),
    mouth ? Math.abs(mouth.cx - (a.cx + b.cx) / 2) / wide : 0,
    mouth ? (mouth.cy - (a.cy + b.cy) / 2) / wide : 0,
    nose ? far(nose.sure) : 0,
    agreed(one.nose, two.nose),
  ];
}
// How much each of them says. Fitted on new pictures by the program that drew
// the ones the net has learned from, so that eight in ten of the answers that
// are 0.8 sure have the eyes, the mouth and the head right.
const SAYS = {
  base: -5.61,
  clues: [
    0.23, 0.33, 0.07, 0.15, -0.97, -0.11, 0.08, -1.32, -0.78, 2.78, -0.07, 0.28,
    -0.88, -0.35, 0.87, -1.54, 0.91, 0.07, 0.71,
  ],
};
function trust(clues: number[]) {
  if (clues.length === 0) return 0;
  const sum = clues.reduce(
    (all, clue, i) => all + clue * SAYS.clues[i]!,
    SAYS.base,
  );
  return 1 / (1 + Math.exp(-sum));
}

// Finds the face in a drawing, a toy, an animal or anything else that has
// one. Null when there is none to be seen. `rest` is waited for before each
// look, which takes about a tenth of a second, so that a page can go on.
export async function readDrawing(
  net: Net,
  pixels: Pixels,
  rest?: () => Promise<void>,
): Promise<DrawnFace | null> {
  const { width, height } = pixels;
  const planes = planesOf(pixels);
  const whole: View = {
    x: width / 2,
    y: height / 2,
    side: Math.max(width, height),
    turn: 0,
  };
  let looks = 0;
  const look = async (x: Float32Array) => {
    looks += 1;
    await rest?.();
    return runNet(net, x);
  };
  const seen = async (view: View) =>
    headsOf(await look(take(planes, view)), MAYBE).map((head) => ({
      head,
      view,
    }));
  let spots = await seen(whole);
  if (spots.length === 0 || spots[0]!.head.sure < 0.4) {
    // Perhaps it is too small to see from here.
    const side = whole.side * 0.55;
    for (const [u, v] of [
      [0.5, 0.5],
      [0.28, 0.28],
      [0.72, 0.28],
      [0.28, 0.72],
      [0.72, 0.72],
    ] as const)
      spots.push(
        ...(await seen({
          x: whole.x + (u - 0.5) * whole.side,
          y: whole.y + (v - 0.5) * whole.side,
          side,
          turn: 0,
        })),
      );
  }
  if (spots.length === 0) return null;
  // The largest of the heads that are about equally sure.
  const worth = ({ head, view }: (typeof spots)[number]) =>
    head.sure * Math.sqrt(Math.max(head.rx, head.ry) * view.side);
  spots = spots.sort((a, b) => worth(b) - worth(a)).slice(0, 2);

  let best: { reading: Reading; view: View; sure: number } | null = null;
  for (const { view: from, head: seen } of spots) {
    for (const fill of FILLS) {
      if ((best && best.sure > ENOUGH) || looks > MANY) break;
      let view = closer(from, seen, 0, fill);
      for (let round = 1; round <= MOST_LOOKS; round += 1) {
        const x = take(planes, view);
        const one = onPicture(await look(x), view, width, height);
        let head = middleHead(one);
        if (!head) break;
        const lean = leanOf(eyesOf(one, head));
        const size = (2 * Math.max(head.rx, head.ry)) / fill;
        const off = Math.hypot(head.cx - 0.5, head.cy - 0.5);
        const settled =
          Math.abs(lean) < LEAN && size > 0.75 && size < 1.33 && off < 0.14;
        if (!settled && round < MOST_LOOKS) {
          view = closer(view, head, Math.abs(lean) < LEAN ? 0 : lean, fill);
          continue;
        }
        const back = turnedBack(await look(flip(x, LOOK)));
        const two = onPicture(back, view, width, height);
        const answer = together(one, two);
        head = middleHead(answer);
        if (!head) break;
        const reading = read(answer, head);
        const clues = cluesOf(
          reading,
          [read(one, head), read(two, head)],
          mostOf(layerOf(answer, "mouth"), head),
          fill !== FILLS[0],
        );
        const sure = trust(clues);
        if (!best || sure > best.sure) best = { reading, view, sure };
        break;
      }
    }
  }
  if (!best || best.reading.eyes.length === 0) return null;
  const { reading, view, sure } = best;
  const wide = closer(view, reading.head, 0, WIDE);
  const around = onPicture(await look(take(planes, wide)), wide, width, height);
  const all = (parts: FoundPart[], from = view) =>
    parts.map((part) => placed(part, from, width, height));
  return {
    sure,
    head: headPlaced(reading.head, view, width, height),
    eyes: all(reading.eyes).sort((a, b) => a.cx - b.cx),
    mouth: reading.mouth && placed(reading.mouth, view, width, height),
    nose: reading.nose && placed(reading.nose, view, width, height),
    ears: all(reading.ears),
    hair: all(reading.hair),
    hands: all(read(around, middleHead(around) ?? CENTRE).hands, wide),
  };
}
