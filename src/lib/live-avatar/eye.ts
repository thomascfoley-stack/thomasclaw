import { along, columnsOf } from "./openings";
import { boxOf, mapOutline, type Outline } from "./outline";
import { distanceTo, fillOutline } from "./raster";
import type { Oval } from "./rig";
import { traceMask } from "./trace-mask";

// An eye measured in pixels of the picture and turned upright: across and
// down are its own, whichever way it leans.
export interface Eye extends Oval {
  // Half its width and height with a little to spare for the lashes.
  wide: number;
  tall: number;
  // How far it leans.
  cos: number;
  sin: number;
  // The opening between its lids: how far that reaches above and below the
  // eye's middle at each step across it, as fractions of `tall`.
  up: Float32Array;
  down: Float32Array;
  // How far below the eye's middle the closed lids meet at each step.
  meet: Float32Array;
  // Dark from edge to edge, with no white for the gaze to move in.
  solid: boolean;
}

export const EYE_STEPS = 128;

// Where the lids meet, as a fraction of the way from the middle of the
// opening to its lower edge: the upper lid does most of the travelling.
const MEET = 0.3;

// The lids work on an oval a little larger than the eye drawn in the rig,
// so an eye marked slightly too small still closes all the way. One whose
// outline was drawn exactly only needs enough to take the lashes along.
const LID_WIDE = 1.15;
const LID_TALL = 1.3;
const DRAWN_WIDE = 1.04;
const DRAWN_TALL = 1.06;
// The furthest an eye is taken to lean, in radians.
const MOST_LEAN = 0.6;

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
const ease = (from: number, to: number, value: number) => {
  const x = clamp((value - from) / (to - from), 0, 1);
  return x * x * (3 - 2 * x);
};

// How far a shape leans from upright (or, if it is wider than tall, from
// level). A round one doesn't.
function leanOf(outline: Outline, size: number): number {
  const cover = fillOutline(outline, size);
  let total = 0;
  let sumX = 0;
  let sumY = 0;
  cover.forEach((part, i) => {
    if (!part) return;
    const x = i % size;
    total += part;
    sumX += part * x;
    sumY += (part * (i - x)) / size;
  });
  if (!total) return 0;
  const cx = sumX / total;
  const cy = sumY / total;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  cover.forEach((part, i) => {
    if (!part) return;
    const x = (i % size) - cx;
    const y = Math.floor(i / size) - cy;
    xx += part * x * x;
    yy += part * y * y;
    xy += part * x * y;
  });
  const long = Math.hypot(xx - yy, 2 * xy) / (xx + yy);
  let lean = Math.atan2(2 * xy, xx - yy) / 2;
  if (Math.abs(lean) > Math.PI / 4) lean -= (Math.sign(lean) * Math.PI) / 2;
  return clamp(lean, -MOST_LEAN, MOST_LEAN) * ease(0.08, 0.25, long);
}

function turned(outline: Outline, cx: number, cy: number, angle: number) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return outline.map((ring) =>
    ring.map((value, i) => {
      const even = i % 2 === 0;
      const x = (even ? value : ring[i - 1]!) - cx;
      const y = (even ? ring[i + 1]! : value) - cy;
      return even ? cx + x * cos - y * sin : cy + x * sin + y * cos;
    }),
  );
}

// The outline of an eye that is partly behind something, carried on under
// what covers it, so its lids and its iris move as if all of it were there.
// `front` marks the pixels that are covered.
function carryUnder(outline: Outline, size: number, front: Uint8Array) {
  const cover = fillOutline(outline, size);
  const toFront = distanceTo((i) => front[i] === 1, size, size);
  const near = 2 + size * 0.008;
  const seen: number[] = [];
  const edge: number[] = [];
  let sumX = 0;
  let sumY = 0;
  let edgeX = 0;
  let edgeY = 0;
  cover.forEach((part, i) => {
    if (part < 0.5 || front[i]) return;
    const x = i % size;
    const y = (i - x) / size;
    seen.push(i);
    sumX += x;
    sumY += y;
    if (toFront[i]! > near) return;
    edge.push(i);
    edgeX += x;
    edgeY += y;
  });
  const breadth = Math.sqrt(seen.length);
  if (edge.length < 0.3 * breadth * near) return outline;
  const middleX = edgeX / edge.length;
  const middleY = edgeY / edge.length;
  let towardX = middleX - sumX / seen.length;
  let towardY = middleY - sumY / seen.length;
  const length = Math.hypot(towardX, towardY);
  if (length < 0.5) return outline;
  towardX /= length;
  towardY /= length;
  const across = (i: number) => {
    const x = i % size;
    const y = (i - x) / size;
    return Math.abs((x - middleX) * towardY - (y - middleY) * towardX);
  };
  const widest = edge.reduce((most, i) => Math.max(most, across(i)), 1);
  const sheet = Uint8Array.from(cover, (part) => (part >= 0.5 ? 255 : 0));
  for (const i of edge) {
    const x = i % size;
    const y = (i - x) / size;
    // Rounded off, like the side of an eye.
    const far =
      near +
      Math.min(0.6 * breadth, 0.7 * widest) *
        Math.sqrt(1 - (across(i) / widest) ** 2);
    for (let step = 1; step <= far; step += 0.5) {
      const nx = Math.round(x + towardX * step);
      const ny = Math.round(y + towardY * step);
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) break;
      const j = ny * size + nx;
      if (front[j] || toFront[j]! <= near) sheet[j] = 255;
    }
  }
  return traceMask(sheet, size) ?? outline;
}

// How far the line of closed lids sags between its corners, in the eye's
// `tall`.
const SAG = 0.16;

// The line closed lids meet along: one smooth curve from corner to corner,
// sagging a little, whatever bumps the outline has in between.
function meetOf(up: Float32Array, down: Float32Array) {
  const at = (i: number) => (i / EYE_STEPS) * 2 - 1;
  const curve = (u: number) => SAG * (1 / 3 - u * u);
  // The straight line closest to the middle of the opening, where a wide
  // opening counts for more.
  let all = 0;
  let sumU = 0;
  let sumV = 0;
  let sumUU = 0;
  let sumUV = 0;
  up.forEach((top, i) => {
    const bottom = down[i]!;
    const u = at(i);
    const weight = top + bottom;
    const v = (bottom - top + MEET * weight) / 2 - curve(u);
    all += weight;
    sumU += weight * u;
    sumV += weight * v;
    sumUU += weight * u * u;
    sumUV += weight * u * v;
  });
  const spread = all * sumUU - sumU * sumU;
  const slope = spread > 1e-6 ? (all * sumUV - sumU * sumV) / spread : 0;
  const start = all > 0 ? (sumV - slope * sumU) / all : 0;
  return up.map((top, i) =>
    clamp(start + slope * at(i) + curve(at(i)), -top, down[i]!),
  );
}

// Whether an eye is as dark near its edge as in its middle.
function isSolid(pixels: Uint8ClampedArray, size: number, eye: Eye) {
  let sum = 0;
  let light = 0;
  let count = 0;
  for (let step = 0; step < 40; step += 1) {
    const turn = (step / 40) * Math.PI * 2;
    const lx = Math.cos(turn) * eye.rx * 0.78;
    const ly = Math.sin(turn) * eye.ry * 0.78;
    const x = Math.round(eye.cx + lx * eye.cos - ly * eye.sin);
    const y = Math.round(eye.cy + lx * eye.sin + ly * eye.cos);
    if (x < 0 || y < 0 || x >= size || y >= size) continue;
    const i = (y * size + x) * 4;
    const tone =
      0.3 * pixels[i]! + 0.59 * pixels[i + 1]! + 0.11 * pixels[i + 2]!;
    sum += tone;
    if (tone > 130) light += 1;
    count += 1;
  }
  return count > 0 && sum / count < 85 && light < count * 0.25;
}

// `at` is the eye in pixels, its outline still in fractions of the picture;
// `front` marks the pixels that something in front of it covers.
export function eyeOf(
  pixels: Uint8ClampedArray,
  size: number,
  at: Oval,
  front: Uint8Array | null = null,
): Eye {
  const up = new Float32Array(EYE_STEPS + 1);
  const down = new Float32Array(EYE_STEPS + 1);
  const plain = () => {
    for (let step = 0; step <= EYE_STEPS; step += 1) {
      const u = (step / EYE_STEPS) * 2 - 1;
      up[step] = Math.sqrt(1 - u * u);
      down[step] = up[step]!;
    }
    const wide = at.rx * LID_WIDE;
    const tall = at.ry * LID_TALL;
    const meet = up.map((half) => MEET * half);
    return { ...at, wide, tall, cos: 1, sin: 0, up, down, meet, solid: false };
  };
  if (!at.outline) return plain();

  const outline = front ? carryUnder(at.outline, size, front) : at.outline;
  const lean = leanOf(outline, size);
  const middleX = at.cx / size;
  const middleY = at.cy / size;
  let upright = turned(outline, middleX, middleY, -lean);
  const box = boxOf(upright);
  const offX = (box.x0 + box.x1) / 2 - middleX;
  const offY = (box.y0 + box.y1) / 2 - middleY;
  // Measured in the middle of the picture, so an eye at its edge doesn't
  // lose a corner when it is turned.
  upright = mapOutline(
    upright,
    (x) => x - middleX - offX + 0.5,
    (y) => y - middleY - offY + 0.5,
  );
  const columns = columnsOf(upright, size);
  if (!columns) return plain();
  const cos = Math.cos(lean);
  const sin = Math.sin(lean);
  const rx = Math.max(1, ((box.x1 - box.x0) / 2) * size);
  const ry = Math.max(1, ((box.y1 - box.y0) / 2) * size);
  const wide = rx * DRAWN_WIDE + 0.5;
  const tall = ry * DRAWN_TALL + 0.5;
  const pad = tall - ry;
  const centre = size / 2;
  for (let step = 0; step <= EYE_STEPS; step += 1) {
    const u = (step / EYE_STEPS) * 2 - 1;
    const x = centre + u * wide;
    const top = (centre - along(columns.top, columns.x0, x) + pad) / tall;
    const bottom = (along(columns.bottom, columns.x0, x) - centre + pad) / tall;
    // The lids meet in the corners, however blunt the outline's ends are.
    const corner = Math.sqrt(1 - clamp((Math.abs(u) - 0.8) / 0.2, 0, 1) ** 2);
    const middle = (bottom - top) / 2;
    const half = ((bottom + top) / 2) * corner;
    up[step] = half - middle;
    down[step] = half + middle;
  }
  const eye: Eye = {
    ...at,
    outline,
    cx: at.cx + (offX * cos - offY * sin) * size,
    cy: at.cy + (offX * sin + offY * cos) * size,
    rx,
    ry,
    wide,
    tall,
    cos,
    sin,
    up,
    down,
    meet: meetOf(up, down),
    solid: false,
  };
  return { ...eye, solid: isSolid(pixels, size, eye) };
}
