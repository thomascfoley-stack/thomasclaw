import { EYE_STEPS, eyeOf, type Eye } from "./eye";
import { fillEye } from "./hidden-eye";
import { irisesOf } from "./iris";
import { cutLayers, type Cut, type Layer } from "./layers";
import { along, columnsOf } from "./openings";
import type { Outline } from "./outline";
import type { AvatarPose } from "./pose";
import { distanceTo, fillGaps, fillOutline, soften } from "./raster";
import { cutOrder, type AvatarRig, type Oval, type Sway } from "./rig";

export interface AvatarEngine {
  size: number;
  // Draws the picture in a pose into `out`: RGBA, size * size * 4 values.
  render(pose: AvatarPose, out: Uint8ClampedArray): void;
}

// A small rectangle of the picture with, for every pixel in it, how far
// away to read its colour from when the part it belongs to moves by 1.
interface Patch {
  x0: number;
  y0: number;
  w: number;
  h: number;
  dx: Float32Array;
  dy: Float32Array;
}

interface Channel {
  patch: Patch;
  amount: (pose: AvatarPose) => number;
}

// How far above and below an eye (in its `tall`) the skin
// gives when the lids move.
const LID_REACH = 1.6;
// The thickness of the line of lashes drawn along the edge of a closing
// lid. The picture's own lashes are under the lid by then.
const LASH = 0.09;
// How quickly the stretch of the skin dies away from a lid's edge.
const LID_CURVE = 1.4;

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
const smooth = (from: number, to: number, value: number) => {
  const x = clamp((value - from) / (to - from), 0, 1);
  return x * x * (3 - 2 * x);
};

// Builds a patch over an oval's bounding box. `at` is called per pixel with
// a cell to fill in; a cell left alone means the pixel does not move.
function patchOver(
  size: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  at: (x: number, y: number, cell: { dx: number; dy: number }) => void,
): Patch {
  const x0 = clamp(Math.floor(cx - rx), 0, size - 1);
  const y0 = clamp(Math.floor(cy - ry), 0, size - 1);
  const w = clamp(Math.ceil(cx + rx), 0, size - 1) - x0 + 1;
  const h = clamp(Math.ceil(cy + ry), 0, size - 1) - y0 + 1;
  const dx = new Float32Array(w * h);
  const dy = new Float32Array(w * h);
  const cell = { dx: 0, dy: 0 };
  for (let row = 0; row < h; row += 1) {
    for (let col = 0; col < w; col += 1) {
      cell.dx = 0;
      cell.dy = 0;
      at(x0 + col, y0 + row, cell);
      dx[row * w + col] = cell.dx;
      dy[row * w + col] = cell.dy;
    }
  }
  return { x0, y0, w, h, dx, dy };
}

// A mouth, the line where its lips meet (its height at each x) and how far
// that line strays from the middle of it.
interface Mouth extends Oval {
  line: (x: number) => number;
  stray: number;
}

// The line of a drawn mouth follows its outline, so a crooked or tilted mouth
// opens along its own lips: down the middle of a closed one, and just under
// the upper lip of one that is open already, whose jaw does the moving. An
// oval's is level.
function mouthOf(size: number, at: Oval): Mouth {
  const columns = at.outline && columnsOf(at.outline, size);
  if (!columns) return { ...at, line: () => at.cy, stray: 0 };
  const { x0, top, bottom } = columns;
  const thick = top.reduce((sum, y, i) => sum + bottom[i]! - y, 0) / top.length;
  const ajar = smooth(0.15, 0.4, thick / (2 * at.rx));
  const middle = top.map((y, i) => y + (bottom[i]! - y) * (0.5 - 0.35 * ajar));
  return {
    ...at,
    ry: Math.max(1, (thick / 2) * (1 + 0.6 * ajar)),
    line: (x) => along(middle, x0, x),
    stray: Math.max(...middle.map((y) => Math.abs(y - at.cy))),
  };
}

// A smile: the corners of the mouth lift and spread, the cheeks follow.
function smilePatch(size: number, mouth: Mouth): Patch {
  const reachX = mouth.rx * 1.9;
  const reachY = Math.max(mouth.ry, mouth.rx * 0.45) * 2.6;
  const tall = reachY + mouth.stray;
  return patchOver(size, mouth.cx, mouth.cy, reachX, tall, (x, y, cell) => {
    const across = (x - mouth.cx) / mouth.rx;
    const u = (x - mouth.cx) / reachX;
    const v = (y - mouth.line(x)) / reachY;
    const far = u * u + v * v;
    if (far >= 1) return;
    const hold = (1 - far) * (1 - far);
    cell.dx = -0.14 * mouth.rx * across * hold;
    cell.dy = -mouth.rx * hold * (0.07 - 0.42 * across * across);
  });
}

// An open mouth: the picture is stretched away from the line of the mouth,
// mostly downwards, the way a jaw drops.
function openPatch(size: number, mouth: Mouth): Patch {
  const reachX = mouth.rx * 1.5;
  const reachY = Math.max(mouth.ry, mouth.rx * 0.3) * 2.4;
  const tall = reachY + mouth.stray;
  return patchOver(size, mouth.cx, mouth.cy, reachX, tall, (x, y, cell) => {
    const across = Math.abs(x - mouth.cx) / mouth.rx;
    const line = mouth.line(x);
    const v = (y - line) / reachY;
    if (across >= 1.5 || Math.abs(v) >= 1) return;
    const hold = (1 - v * v) * (1 - v * v) * (1 - smooth(0.9, 1.5, across));
    cell.dy = -(v > 0 ? 0.62 : 0.2) * (y - line) * hold;
  });
}

// A nose that wiggles from side to side.
function nosePatch(size: number, nose: Oval): Patch {
  const reachX = nose.rx * 1.4;
  const reachY = nose.ry * 1.4;
  return patchOver(size, nose.cx, nose.cy, reachX, reachY, (x, y, cell) => {
    const u = (x - nose.cx) / reachX;
    const v = (y - nose.cy) / reachY;
    const far = u * u + v * v;
    if (far >= 1) return;
    cell.dx = -0.24 * nose.rx * (1 - far) * (1 - far);
  });
}

// The brow over an eye, which lifts and lowers. Tall cartoon eyes have brows
// no thicker than others, so their height doesn't count: the patch would reach
// into a cap or the edge of the head and bend it.
function browPatch(size: number, eye: Oval): Patch {
  const tall = Math.min(eye.ry, eye.rx * 0.6);
  const cy = eye.cy - eye.ry - tall * 1.5;
  const reachX = eye.rx * 1.7;
  const reachY = tall * 1.5;
  return patchOver(size, eye.cx, cy, reachX, reachY, (x, y, cell) => {
    const u = (x - eye.cx) / reachX;
    const v = (y - cy) / reachY;
    const far = u * u + v * v;
    if (far >= 1) return;
    cell.dy = 0.5 * tall * (1 - far) * (1 - far);
  });
}

// An eye that is dark from edge to edge glances by moving as a whole, its
// lids and the skin around it along with it.
function glancePatch(size: number, eye: Eye, across: boolean): Patch {
  const reach = 2.1;
  const wide = Math.hypot(eye.rx * eye.cos, eye.ry * eye.sin) * reach;
  const tall = Math.hypot(eye.rx * eye.sin, eye.ry * eye.cos) * reach;
  return patchOver(size, eye.cx, eye.cy, wide, tall, (x, y, cell) => {
    const px = x - eye.cx;
    const py = y - eye.cy;
    const far = Math.hypot(
      (px * eye.cos + py * eye.sin) / eye.rx,
      (py * eye.cos - px * eye.sin) / eye.ry,
    );
    const hold = 1 - smooth(1.15, reach, far);
    if (across) cell.dx = -0.3 * eye.rx * hold;
    else cell.dy = -0.12 * eye.ry * hold;
  });
}

// A part that hangs from a point and swings across it: still where it is
// attached, moving most at its far end.
function swayPatch(size: number, sway: Sway): Patch {
  let alongX = sway.cx - sway.ax;
  let alongY = sway.cy - sway.ay;
  const offset = Math.hypot(alongX, alongY);
  if (offset < 0.5) {
    alongX = 0;
    alongY = -1;
  } else {
    alongX /= offset;
    alongY /= offset;
  }
  const span = offset + Math.hypot(sway.rx * alongX, sway.ry * alongY);
  return patchOver(size, sway.cx, sway.cy, sway.rx, sway.ry, (x, y, cell) => {
    const u = (x - sway.cx) / sway.rx;
    const v = (y - sway.cy) / sway.ry;
    const far = Math.sqrt(u * u + v * v);
    if (far >= 1) return;
    const out = clamp(
      ((x - sway.ax) * alongX + (y - sway.ay) * alongY) / span,
      0,
      1,
    );
    const swing = (1 - smooth(0.82, 1, far)) * out ** 1.3 * 0.12 * span;
    cell.dx = alongY * swing;
    cell.dy = -alongX * swing;
  });
}

// How much of the head's turn each pixel takes: all of it in the middle of
// the face, none a little past its edge.
function domeOf(size: number, head: Oval): Float32Array {
  const dome = new Float32Array(size * size);
  const hold = (far: number) => (far < 1 ? (1 - far) ** 1.5 : 0);
  if (head.outline) {
    // Measured from the drawn edge inwards instead of from a centre.
    const cover = fillOutline(head.outline, size);
    const inside = distanceTo((i) => cover[i]! < 0.5, size, size);
    const outside = distanceTo((i) => cover[i]! >= 0.5, size, size);
    const deepest = Math.max(
      1,
      inside.reduce((most, far) => (far < 1e5 ? Math.max(most, far) : most), 0),
    );
    const edge = soften(
      inside.map(
        (far, i) => 1 - (Math.min(far, deepest) - outside[i]!) / deepest,
      ),
      size,
      size,
      deepest * 0.15,
    );
    return edge.map((far) => hold((Math.max(0, far) / 1.25) ** 2));
  }
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = (x - head.cx) / (head.rx * 1.25);
      const v = (y - head.cy) / (head.ry * 1.25);
      dome[y * size + x] = hold(u * u + v * v);
    }
  }
  return dome;
}

// How unlike two colours are, 0 to 1.
const apart = (
  red: number,
  green: number,
  blue: number,
  from: readonly [number, number, number],
) =>
  (Math.abs(red - from[0]) +
    Math.abs(green - from[1]) +
    Math.abs(blue - from[2])) /
  765;

// The colour of the skin around an eye: the middle of what a ring around it
// shows, so that a brow, a fringe or a highlight on the ring doesn't count.
// `marked` are the pixels of drawn parts, which aren't skin.
function skinAround(
  pixels: Uint8ClampedArray,
  size: number,
  eye: Eye,
  marked: Uint8Array | null,
) {
  // Just outside an eye whose edge is known, and not below it: lids come down
  // from above. Else well clear of where the eye may be.
  const drawn = !!eye.outline;
  const wide = drawn ? eye.wide * 1.15 + 2 : eye.rx * 1.9;
  const tall = drawn ? eye.tall * 1.15 + 2 : eye.ry * 2.6;
  const seen: [number, number, number, number][] = [];
  const look = (choosy: boolean) => {
    for (let step = 0; step < 48; step += 1) {
      const angle = (step / 48) * Math.PI * 2;
      const lx = Math.cos(angle) * wide;
      const ly = Math.sin(angle) * tall;
      const x = clamp(
        Math.round(eye.cx + lx * eye.cos - ly * eye.sin),
        0,
        size - 1,
      );
      const y = clamp(
        Math.round(eye.cy + lx * eye.sin + ly * eye.cos),
        0,
        size - 1,
      );
      if (choosy && (marked?.[y * size + x] || Math.sin(angle) > 0.4)) continue;
      const i = (y * size + x) * 4;
      // Nothing see-through is skin.
      if (drawn && pixels[i + 3]! < 128) continue;
      const red = pixels[i] ?? 0;
      const green = pixels[i + 1] ?? 0;
      const blue = pixels[i + 2] ?? 0;
      seen.push([red, green, blue, red * 0.3 + green * 0.59 + blue * 0.11]);
    }
  };
  if (drawn) look(true);
  if (seen.length < 6) {
    seen.length = 0;
    look(false);
  }
  if (seen.length === 0) seen.push([0, 0, 0, 0]);
  seen.sort((a, b) => a[3] - b[3]);
  let middle = seen.slice(22, 39);
  if (drawn) {
    // Whatever colour most of the ring agrees on.
    const alike = seen.map(([red, green, blue]) =>
      seen.filter((other) => {
        const from = [other[0], other[1], other[2]] as const;
        return apart(red, green, blue, from) < 0.12;
      }),
    );
    middle = alike.reduce((most, some) =>
      some.length > most.length ? some : most,
    );
  }
  const mean = (k: 0 | 1 | 2) =>
    middle.reduce((sum, colour) => sum + colour[k], 0) / middle.length;
  return [mean(0), mean(1), mean(2)] as const;
}

// The face with its eyes painted over: what the lids of an eye whose edge is
// known are made of. Only what is close by and looks like the skin around the
// eyes is spread over them, so no lashes or brows get into it. Null when there
// is no such skin. `marked` are the pixels of drawn parts.
function lidsOf(
  source: Float32Array,
  size: number,
  eyes: Eye[],
  skins: (readonly [number, number, number])[],
  marked: Uint8Array,
): Float32Array | null {
  const drawn = eyes.flatMap((eye, e) =>
    eye.outline
      ? [{ skin: skins[e]!, reach: Math.max(eye.rx, eye.ry), eye }]
      : [],
  );
  const rim = Math.max(1.5, size * 0.012);
  const toMarked = distanceTo((i) => marked[i] === 1, size, size);
  const alike = Uint8Array.from(toMarked, (far, i) => {
    if (far <= rim || source[i * 4 + 3]! < 250) return 0;
    const x = i % size;
    const y = (i - x) / size;
    const [red, green, blue] = source.subarray(i * 4, i * 4 + 3);
    return drawn.some(
      ({ skin, reach, eye }) =>
        Math.hypot(x - eye.cx, y - eye.cy) < 1.8 * reach + rim &&
        apart(red!, green!, blue!, skin) < 0.16,
    )
      ? 1
      : 0;
  });
  // Where skin meets something else the two are mixed, so that is left out
  // as long as enough remains.
  const inner = distanceTo((i) => alike[i] === 0, size, size);
  const clean = Uint8Array.from(inner, (far) => (far > 1.2 ? 1 : 0));
  const count = (cells: Uint8Array) => cells.reduce((sum, on) => sum + on, 0);
  if (count(alike) < 12) return null;
  const lids = source.slice();
  fillGaps(lids, count(clean) < 12 ? alike : clean, size, size);
  return lids;
}

// Makes an engine for one picture at one size. `pixels` is the picture as
// RGBA, size * size * 4 values, and the rig says where its parts are.
//
// Nothing is redrawn: every frame is the same picture read through a map
// that says, for each pixel, where its colour comes from. The head turning
// slides the middle of the face more than its edge; smiles, brows, the
// nose and swaying parts each add a small local shift; and the eyelids
// stretch the skin above and below each eye over it. A nose or swaying part
// whose exact outline was drawn is cut out and moves over the rest instead
// (cutLayers), so it takes nothing along that it overlaps.
export function createAvatarEngine(
  pixels: Uint8ClampedArray,
  size: number,
  rig: AvatarRig,
): AvatarEngine {
  const count = size * size;
  const last = size - 1;
  const toPixels = <T extends Oval>(oval: T): T => ({
    ...oval,
    cx: oval.cx * size,
    cy: oval.cy * size,
    rx: Math.max(1, oval.rx * size),
    ry: Math.max(1, oval.ry * size),
  });

  // Colours multiplied by their opacity, so see-through edges blend cleanly.
  let source: Float32Array = new Float32Array(count * 4);
  for (let i = 0; i < count * 4; i += 4) {
    const alpha = (pixels[i + 3] ?? 0) / 255;
    source[i] = (pixels[i] ?? 0) * alpha;
    source[i + 1] = (pixels[i + 1] ?? 0) * alpha;
    source[i + 2] = (pixels[i + 2] ?? 0) * alpha;
    source[i + 3] = pixels[i + 3] ?? 0;
  }

  const head = toPixels(rig.head);
  const swayAt = (sway: Sway): Sway => ({
    ...sway,
    ...toPixels(sway),
    ax: sway.ax * size,
    ay: sway.ay * size,
  });
  // A beard around a mouth, or a patch of fur around an eye, moves with the
  // picture instead: cut out, it would lie over what is inside it and keep
  // that still.
  const faces = [...rig.eyes, ...(rig.mouth ? [rig.mouth] : [])].map(toPixels);
  const holdsFace = (outline: Outline) => {
    const cover = fillOutline(outline, size);
    return faces.some((at) => {
      let all = 0;
      let held = 0;
      cover.forEach((part, i) => {
        const x = i % size;
        const y = (i - x) / size;
        if (Math.hypot((x - at.cx) / at.rx, (y - at.cy) / at.ry) > 1) return;
        all += 1;
        held += part;
      });
      return all > 0 && held > 0.8 * all;
    });
  };
  const cuts = cutOrder(rig).flatMap((part): Cut[] => {
    if (part.kind === "nose") {
      const { nose } = rig;
      return nose?.outline && !holdsFace(nose.outline)
        ? [{ kind: "nose", outline: nose.outline, at: toPixels(nose) }]
        : [];
    }
    const { index } = part;
    const sway = rig.sways[index];
    return sway?.outline && (sway.hand || !holdsFace(sway.outline))
      ? [{ kind: "sway", outline: sway.outline, at: swayAt(sway), index }]
      : [];
  });
  // Where any of some drawn shapes lies.
  const markOf = (outlines: (Outline | undefined)[]) => {
    const covers = outlines.flatMap((outline) =>
      outline ? [fillOutline(outline, size)] : [],
    );
    if (covers.length === 0) return null;
    return Uint8Array.from({ length: count }, (_, i) =>
      covers.some((cover) => cover[i]! >= 0.5) ? 1 : 0,
    );
  };
  const inFront = cuts.map(({ outline }) => outline);
  const front = markOf(inFront);
  const marked = markOf([
    ...inFront,
    ...rig.eyes.map(({ outline }) => outline),
    rig.mouth?.outline,
  ]);
  const eyes = rig.eyes.map((eye) => eyeOf(pixels, size, toPixels(eye), front));
  const skins = eyes.map((eye) => skinAround(pixels, size, eye, marked));
  const turnX = 0.16 * head.rx;
  const turnY = 0.12 * head.ry;
  const dome = domeOf(size, head);

  const channels: Channel[] = [];
  if (rig.mouth) {
    const mouth = mouthOf(size, toPixels(rig.mouth));
    channels.push({ patch: smilePatch(size, mouth), amount: (p) => p.smile });
    channels.push({ patch: openPatch(size, mouth), amount: (p) => p.open });
  }
  for (const eye of eyes) {
    channels.push({ patch: browPatch(size, eye), amount: (p) => p.brow });
    if (!eye.solid) continue;
    channels.push(
      { patch: glancePatch(size, eye, true), amount: (p) => p.gazeX },
      { patch: glancePatch(size, eye, false), amount: (p) => p.gazeY },
    );
  }
  rig.sways.forEach((sway, index) => {
    if (cuts.some((cut) => cut.kind === "sway" && cut.index === index)) return;
    channels.push({
      patch: swayPatch(size, swayAt(sway)),
      amount: (p) => p.sways[index] ?? 0,
    });
  });
  if (rig.nose && !cuts.some(({ kind }) => kind === "nose")) {
    const nose = toPixels(rig.nose);
    channels.push({ patch: nosePatch(size, nose), amount: (p) => p.nose });
  }
  let layers: Layer[] = [];
  if (front) {
    const cut = cutLayers(source, size, cuts, dome, (base) => {
      eyes.forEach((eye, e) => {
        const seen = rig.eyes[e]?.outline;
        if (seen && eye.outline) fillEye(base, size, seen, eye.outline, front);
      });
    });
    layers = cut.layers;
    source = cut.base;
  }
  const irises = irisesOf(source, size, eyes);
  const around = markOf([
    ...inFront,
    ...eyes.map(({ outline }) => outline),
    rig.mouth?.outline,
  ]);
  const lids = around && lidsOf(source, size, eyes, skins, around);

  const shiftX = new Float32Array(count);
  const shiftY = new Float32Array(count);

  function render(pose: AvatarPose, out: Uint8ClampedArray) {
    shiftX.fill(0);
    shiftY.fill(0);
    for (const { patch, amount } of channels) {
      const by = amount(pose);
      if (Math.abs(by) < 0.002) continue;
      for (let row = 0; row < patch.h; row += 1) {
        const base = (patch.y0 + row) * size + patch.x0;
        for (let col = 0; col < patch.w; col += 1) {
          const cell = row * patch.w + col;
          shiftX[base + col]! += by * patch.dx[cell]!;
          shiftY[base + col]! += by * patch.dy[cell]!;
        }
      }
    }

    const slideX = pose.turnX * turnX;
    const slideY = pose.turnY * turnY;
    const turned = layers.map(({ turn }) => turn?.(slideX, slideY) ?? null);
    let o = 0;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1, o += 4) {
        const weight = dome[y * size + x]!;
        let qx = x - slideX * weight;
        let qy = y - slideY * weight;

        // The cut-out parts over this pixel, the front one first, and how
        // much of what is behind them still shows.
        let overRed = 0;
        let overGreen = 0;
        let overBlue = 0;
        let overAlpha = 0;
        let rest = 1;
        for (let index = 0; index < layers.length; index += 1) {
          const layer = layers[index]!;
          const { w, h, colour } = layer;
          const moved = turned[index]!;
          const gx = (moved ? x - moved.x : qx) - layer.x0;
          const gy = (moved ? y - moved.y : qy) - layer.y0;
          if (gx < 0 || gy < 0 || gx > w - 1 || gy > h - 1) continue;
          const here = Math.round(gy) * w + Math.round(gx);
          const by = layer.amount(pose);
          const lx = clamp(
            gx + by * (layer.dx[here]! + by * layer.ex[here]!),
            0,
            w - 1,
          );
          const ly = clamp(
            gy + by * (layer.dy[here]! + by * layer.ey[here]!),
            0,
            h - 1,
          );
          const left = Math.floor(lx);
          const top = Math.floor(ly);
          const beside = left < w - 1 ? 4 : 0;
          const a = (top * w + left) * 4;
          const c = top < h - 1 ? a + w * 4 : a;
          const tx = lx - left;
          const ty = ly - top;
          const wa = (1 - tx) * (1 - ty) * rest;
          const wb = tx * (1 - ty) * rest;
          const wc = (1 - tx) * ty * rest;
          const wd = tx * ty * rest;
          const b = a + beside;
          const d = c + beside;
          const alpha =
            colour[a + 3]! * wa +
            colour[b + 3]! * wb +
            colour[c + 3]! * wc +
            colour[d + 3]! * wd;
          if (alpha < 0.5) continue;
          overRed +=
            colour[a]! * wa +
            colour[b]! * wb +
            colour[c]! * wc +
            colour[d]! * wd;
          overGreen +=
            colour[a + 1]! * wa +
            colour[b + 1]! * wb +
            colour[c + 1]! * wc +
            colour[d + 1]! * wd;
          overBlue +=
            colour[a + 2]! * wa +
            colour[b + 2]! * wb +
            colour[c + 2]! * wc +
            colour[d + 2]! * wd;
          overAlpha += alpha;
          rest -= alpha / 255;
          if (rest < 0.004) break;
        }
        if (rest < 0.004) {
          out[o] = overRed;
          out[o + 1] = overGreen;
          out[o + 2] = overBlue;
          out[o + 3] = 255;
          continue;
        }

        const near =
          clamp(Math.round(qy), 0, last) * size +
          clamp(Math.round(qx), 0, last);
        qx += shiftX[near]!;
        qy += shiftY[near]!;
        let shade = 1;
        // How much of this pixel is eyelid, and which eye's.
        let cover = 0;
        let lidOf = 0;
        // How much of it is the very edge of a lid, and how dark that is.
        let edge = 0;
        let edgeShade = 1;
        // The same for an eye with lids of its own: how much of the pixel
        // they cover, which place on them shows and how dark it is there.
        let lidPart = 0;
        let lidAt = 0;
        let lidShade = 1;
        // The eye whose iris has moved away here, and the place on its white.
        let irisAt = -1;
        let whiteX = 0;
        let whiteY = 0;

        for (let e = 0; e < eyes.length; e += 1) {
          const eye = eyes[e]!;
          const { wide, tall, cos, sin } = eye;
          const px = qx - eye.cx;
          const py = qy - eye.cy;
          let lx = px * cos + py * sin;
          const u = lx / wide;
          if (u <= -1 || u >= 1) continue;
          const v = (py * cos - px * sin) / tall;
          if (v <= -LID_REACH || v >= LID_REACH) continue;
          const closed = pose.blink[e] ?? 0;
          // The eye's opening at this column: its top, its bottom, and the
          // line the lids close to.
          const step = ((u + 1) / 2) * EYE_STEPS;
          const up = along(eye.up, 0, step);
          const down = along(eye.down, 0, step);
          const half = (up + down) / 2;
          const middle = (down - up) / 2;
          const meet = along(eye.meet, 0, step);
          const lid =
            closed >= 0
              ? -up + closed * (meet + up)
              : -up + 0.6 * closed * half;
          const under =
            closed >= 0
              ? down - closed * (down - meet)
              : down - 0.35 * closed * half;
          let from = v;
          // How firmly the line of the lashes is drawn: not at all on an
          // open eye, fully on one that is most of the way shut.
          const drawn = smooth(0.15, 0.7, closed) * Math.sqrt(half);
          const own = lids && eye.outline && closed > 0;
          if (own && (v < lid || v > under)) {
            // Lids of its own are drawn over the eye, and nothing around it
            // moves. Just past the eye's edge they fade into the skin.
            const past = Math.max(-up - v, v - down) * tall;
            const part =
              (1 - smooth(1, 2 + size * 0.008, past)) * smooth(0, 0.08, closed);
            if (part <= lidPart) continue;
            lidPart = part;
            lidAt =
              (clamp(Math.round(qy), 0, last) * size +
                clamp(Math.round(qx), 0, last)) *
              4;
            const above = lid - v;
            lidShade =
              v < lid
                ? (1 - 0.5 * drawn * Math.exp(-((above / LASH) ** 2))) *
                  (1 - 0.12 * drawn * Math.exp(-above / 0.5))
                : 1 - 0.3 * drawn * Math.exp(-(((v - under) / LASH) ** 2));
            continue;
          }
          if (v < lid) {
            // Upper lid: the skin just above the eye, stretched down over
            // it. The stretch dies away quickly, so the brow barely moves.
            from =
              v -
              (lid + up) * ((v + LID_REACH) / (lid + LID_REACH)) ** LID_CURVE;
            const above = lid - v;
            cover = closed > 0 ? smooth(-up - 0.35, -up, v) : 0;
            lidOf = e;
            shade =
              (1 - 0.5 * drawn * Math.exp(-((above / LASH) ** 2))) *
              (1 - 0.1 * drawn * Math.exp(-above / 0.5));
          } else if (v > under) {
            // Lower lid: the skin below, stretched up.
            from =
              v +
              (down - under) *
                ((LID_REACH - v) / (LID_REACH - under)) ** LID_CURVE;
            shade = 1 - 0.3 * drawn * Math.exp(-(((v - under) / LASH) ** 2));
            cover = closed > 0 ? 1 - smooth(down, down + 0.25, v) : 0;
            lidOf = e;
          } else {
            if (closed < 0) {
              // Wide eyes: the eye itself is stretched to fill the opening.
              from =
                v < meet
                  ? meet + ((v - meet) * (-up - meet)) / (lid - meet)
                  : meet + ((v - meet) * (down - meet)) / (under - meet);
            } else if (closed > 0) {
              // The lid's edge lies across this pixel: part of it is skin.
              // The steeper the edge runs here, the nearer it is.
              const i = Math.min(EYE_STEPS - 1, Math.floor(step));
              const rate = (EYE_STEPS * tall) / (2 * wide);
              const upRate = (eye.up[i + 1]! - eye.up[i]!) * rate;
              const downRate = (eye.down[i + 1]! - eye.down[i]!) * rate;
              const meetRate = (eye.meet[i + 1]! - eye.meet[i]!) * rate;
              const gap = Math.min(
                ((v - lid) * tall) /
                  Math.hypot(1, closed * (meetRate + upRate) - upRate),
                ((under - v) * tall) /
                  Math.hypot(1, downRate - closed * (downRate - meetRate)),
              );
              if (gap < 1 && own) {
                lidPart = Math.max(
                  lidPart,
                  (1 - gap) * smooth(0, 0.08, closed),
                );
                lidShade = 1 - 0.45 * drawn;
                lidAt =
                  (clamp(Math.round(qy), 0, last) * size +
                    clamp(Math.round(qx), 0, last)) *
                  4;
              } else if (gap < 1) {
                edge = (1 - gap) * smooth(0, 0.08, closed);
                edgeShade = 1 - 0.45 * drawn;
                lidOf = e;
              }
            }
            // The gaze: the iris slides in one piece and the white of the
            // eye around it takes up the slack.
            const far = Math.max(
              Math.hypot(lx / eye.rx, ((from - middle) * tall) / eye.ry),
              half > 0 ? Math.abs(from - middle) / half : 1,
            );
            const looks = pose.gazeX !== 0 || pose.gazeY !== 0;
            if (irises?.free[e] && looks && closed >= 0) {
              // An iris in the clear slides as it is, behind the lids.
              irisAt = e;
              whiteX = qx;
              whiteY = qy;
              lx -= pose.gazeX * 0.26 * eye.rx;
              from -= (pose.gazeY * 0.18 * eye.ry) / tall;
            } else if (far < 1) {
              const hold = (1 - smooth(0.35, 1, far)) * (eye.solid ? 0.6 : 1);
              lx -= pose.gazeX * 0.3 * eye.rx * hold;
              from -= (pose.gazeY * 0.22 * hold * eye.ry) / tall;
            }
          }
          const ly = from * tall;
          qx = eye.cx + lx * cos - ly * sin;
          qy = eye.cy + lx * sin + ly * cos;
          // It shows this eye from here on, even next to another one.
          if (irisAt >= 0) break;
        }

        const fx = clamp(qx, 0, last);
        const fy = clamp(qy, 0, last);
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const x1 = Math.min(x0 + 1, last);
        const y1 = Math.min(y0 + 1, last);
        const ax = fx - x0;
        const ay = fy - y0;
        const a = (y0 * size + x0) * 4;
        const b = (y0 * size + x1) * 4;
        const c = (y1 * size + x0) * 4;
        const d = (y1 * size + x1) * 4;
        const wa = (1 - ax) * (1 - ay);
        const wb = ax * (1 - ay);
        const wc = (1 - ax) * ay;
        const wd = ax * ay;
        let red =
          source[a]! * wa + source[b]! * wb + source[c]! * wc + source[d]! * wd;
        let green =
          source[a + 1]! * wa +
          source[b + 1]! * wb +
          source[c + 1]! * wc +
          source[d + 1]! * wd;
        let blue =
          source[a + 2]! * wa +
          source[b + 2]! * wb +
          source[c + 2]! * wc +
          source[d + 2]! * wd;
        let alpha =
          source[a + 3]! * wa +
          source[b + 3]! * wb +
          source[c + 3]! * wc +
          source[d + 3]! * wd;
        if (irises && irisAt >= 0) {
          const { whites } = irises;
          const iris = irises.covers[irisAt]!;
          const shown =
            iris[a >> 2]! * wa +
            iris[b >> 2]! * wb +
            iris[c >> 2]! * wc +
            iris[d >> 2]! * wd;
          const bx = clamp(whiteX, 0, last);
          const by = clamp(whiteY, 0, last);
          const left = Math.floor(bx);
          const top = Math.floor(by);
          const tx = bx - left;
          const ty = by - top;
          const e = (top * size + left) * 4;
          const f = left < last ? e + 4 : e;
          const g = top < last ? e + size * 4 : e;
          const h = g + f - e;
          const we = (1 - tx) * (1 - ty) * (1 - shown);
          const wf = tx * (1 - ty) * (1 - shown);
          const wg = (1 - tx) * ty * (1 - shown);
          const wh = tx * ty * (1 - shown);
          red =
            red * shown +
            whites[e]! * we +
            whites[f]! * wf +
            whites[g]! * wg +
            whites[h]! * wh;
          green =
            green * shown +
            whites[e + 1]! * we +
            whites[f + 1]! * wf +
            whites[g + 1]! * wg +
            whites[h + 1]! * wh;
          blue =
            blue * shown +
            whites[e + 2]! * we +
            whites[f + 2]! * wf +
            whites[g + 2]! * wg +
            whites[h + 2]! * wh;
          alpha =
            alpha * shown +
            whites[e + 3]! * we +
            whites[f + 3]! * wf +
            whites[g + 3]! * wg +
            whites[h + 3]! * wh;
        }
        if (alpha < 0.5 && overAlpha === 0) {
          out[o] = 0;
          out[o + 1] = 0;
          out[o + 2] = 0;
          out[o + 3] = 0;
          continue;
        }
        const scale = alpha < 0.5 ? 0 : 255 / alpha;
        red *= scale;
        green *= scale;
        blue *= scale;
        if (cover > 0) {
          // An eyelid is skin: where the stretch pulled in something else
          // (a brow, a fringe, the frame of a pair of glasses), use the
          // colour of the skin around the eye instead.
          const skin = skins[lidOf]!;
          const mix = cover * smooth(0.05, 0.16, apart(red, green, blue, skin));
          red += (skin[0] - red) * mix;
          green += (skin[1] - green) * mix;
          blue += (skin[2] - blue) * mix;
        }
        if (edge > 0) {
          const skin = skins[lidOf]!;
          red += (skin[0] * edgeShade - red) * edge;
          green += (skin[1] * edgeShade - green) * edge;
          blue += (skin[2] * edgeShade - blue) * edge;
        }
        if (lids && lidPart > 0) {
          red += (lids[lidAt]! * lidShade - red) * lidPart;
          green += (lids[lidAt + 1]! * lidShade - green) * lidPart;
          blue += (lids[lidAt + 2]! * lidShade - blue) * lidPart;
        }
        if (overAlpha > 0) {
          const under = (rest * alpha) / 255;
          const total = overAlpha + rest * alpha;
          out[o] = ((overRed + red * shade * under) * 255) / total;
          out[o + 1] = ((overGreen + green * shade * under) * 255) / total;
          out[o + 2] = ((overBlue + blue * shade * under) * 255) / total;
          out[o + 3] = total;
          continue;
        }
        out[o] = red * shade;
        out[o + 1] = green * shade;
        out[o + 2] = blue * shade;
        out[o + 3] = alpha;
      }
    }
  }

  return { size, render };
}
