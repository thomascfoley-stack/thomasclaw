import type { AvatarPose } from "./pose";
import type { AvatarRig, Oval, Sway } from "./rig";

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

// The lids work on an oval a little larger than the eye drawn in the rig,
// so an eye marked slightly too small still closes all the way.
const LID_WIDE = 1.15;
const LID_TALL = 1.3;
// How far above and below an eye (in those taller eye heights) the skin
// gives when the lids move.
const LID_REACH = 1.6;
// Where the lids meet, as a fraction of the way from the eye's middle to
// its lower edge: the upper lid does most of the travelling.
const MEET = 0.3;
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

// A smile: the corners of the mouth lift and spread, the cheeks follow.
function smilePatch(size: number, mouth: Oval): Patch {
  const reachX = mouth.rx * 1.9;
  const reachY = Math.max(mouth.ry, mouth.rx * 0.45) * 2.6;
  return patchOver(size, mouth.cx, mouth.cy, reachX, reachY, (x, y, cell) => {
    const across = (x - mouth.cx) / mouth.rx;
    const u = (x - mouth.cx) / reachX;
    const v = (y - mouth.cy) / reachY;
    const far = u * u + v * v;
    if (far >= 1) return;
    const hold = (1 - far) * (1 - far);
    cell.dx = -0.14 * mouth.rx * across * hold;
    cell.dy = -mouth.rx * hold * (0.07 - 0.42 * across * across);
  });
}

// An open mouth: the picture is stretched away from the line of the mouth,
// mostly downwards, the way a jaw drops.
function openPatch(size: number, mouth: Oval): Patch {
  const reachX = mouth.rx * 1.5;
  const reachY = Math.max(mouth.ry, mouth.rx * 0.3) * 2.4;
  return patchOver(size, mouth.cx, mouth.cy, reachX, reachY, (x, y, cell) => {
    const across = Math.abs(x - mouth.cx) / mouth.rx;
    const v = (y - mouth.cy) / reachY;
    if (across >= 1.5 || Math.abs(v) >= 1) return;
    const hold = (1 - v * v) * (1 - v * v) * (1 - smooth(0.9, 1.5, across));
    cell.dy = -(v > 0 ? 0.62 : 0.2) * (y - mouth.cy) * hold;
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

// The brow over an eye, which lifts and lowers.
function browPatch(size: number, eye: Oval): Patch {
  const cy = eye.cy - eye.ry * 2.3;
  const reachX = eye.rx * 1.7;
  const reachY = eye.ry * 1.5;
  return patchOver(size, eye.cx, cy, reachX, reachY, (x, y, cell) => {
    const u = (x - eye.cx) / reachX;
    const v = (y - cy) / reachY;
    const far = u * u + v * v;
    if (far >= 1) return;
    cell.dy = 0.5 * eye.ry * (1 - far) * (1 - far);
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

// The colour of the skin around an eye: the middle of what a ring around it
// shows, so that a brow, a fringe or a highlight on the ring doesn't count.
function skinAround(pixels: Uint8ClampedArray, size: number, eye: Oval) {
  const seen: [number, number, number, number][] = [];
  for (let step = 0; step < 48; step += 1) {
    const angle = (step / 48) * Math.PI * 2;
    const x = clamp(
      Math.round(eye.cx + Math.cos(angle) * eye.rx * 1.9),
      0,
      size - 1,
    );
    const y = clamp(
      Math.round(eye.cy + Math.sin(angle) * eye.ry * 2.6),
      0,
      size - 1,
    );
    const i = (y * size + x) * 4;
    const red = pixels[i] ?? 0;
    const green = pixels[i + 1] ?? 0;
    const blue = pixels[i + 2] ?? 0;
    seen.push([red, green, blue, red * 0.3 + green * 0.59 + blue * 0.11]);
  }
  seen.sort((a, b) => a[3] - b[3]);
  const middle = seen.slice(22, 39);
  const mean = (k: 0 | 1 | 2) =>
    middle.reduce((sum, colour) => sum + colour[k], 0) / middle.length;
  return [mean(0), mean(1), mean(2)] as const;
}

// Makes an engine for one picture at one size. `pixels` is the picture as
// RGBA, size * size * 4 values, and the rig says where its parts are.
//
// Nothing is redrawn: every frame is the same picture read through a map
// that says, for each pixel, where its colour comes from. The head turning
// slides the middle of the face more than its edge; smiles, brows, the
// nose and swaying parts each add a small local shift; and the eyelids
// stretch the skin above and below each eye over it.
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
  const source = new Float32Array(count * 4);
  for (let i = 0; i < count * 4; i += 4) {
    const alpha = (pixels[i + 3] ?? 0) / 255;
    source[i] = (pixels[i] ?? 0) * alpha;
    source[i + 1] = (pixels[i + 1] ?? 0) * alpha;
    source[i + 2] = (pixels[i + 2] ?? 0) * alpha;
    source[i + 3] = pixels[i + 3] ?? 0;
  }

  const head = toPixels(rig.head);
  const eyes = rig.eyes.map(toPixels);
  const skins = eyes.map((eye) => skinAround(pixels, size, eye));
  const turnX = 0.16 * head.rx;
  const turnY = 0.12 * head.ry;
  // How much of the head's turn each pixel takes: all of it in the middle
  // of the face, none past the edge of the head.
  const dome = new Float32Array(count);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = (x - head.cx) / (head.rx * 1.25);
      const v = (y - head.cy) / (head.ry * 1.25);
      const far = u * u + v * v;
      dome[y * size + x] = far < 1 ? (1 - far) ** 1.5 : 0;
    }
  }

  const channels: Channel[] = [];
  if (rig.mouth) {
    const mouth = toPixels(rig.mouth);
    channels.push({ patch: smilePatch(size, mouth), amount: (p) => p.smile });
    channels.push({ patch: openPatch(size, mouth), amount: (p) => p.open });
  }
  if (rig.nose) {
    const nose = toPixels(rig.nose);
    channels.push({ patch: nosePatch(size, nose), amount: (p) => p.nose });
  }
  for (const eye of eyes) {
    channels.push({ patch: browPatch(size, eye), amount: (p) => p.brow });
  }
  rig.sways.forEach((sway, index) => {
    const part = {
      ...toPixels(sway),
      ax: sway.ax * size,
      ay: sway.ay * size,
    };
    channels.push({
      patch: swayPatch(size, part),
      amount: (p) => p.sways[index] ?? 0,
    });
  });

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
    let o = 0;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1, o += 4) {
        const weight = dome[y * size + x]!;
        let qx = x - slideX * weight;
        let qy = y - slideY * weight;
        const near =
          clamp(Math.round(qy), 0, last) * size +
          clamp(Math.round(qx), 0, last);
        qx += shiftX[near]!;
        qy += shiftY[near]!;
        let shade = 1;
        // How much of this pixel is eyelid, and which eye's.
        let cover = 0;
        let lidOf = 0;

        for (let e = 0; e < eyes.length; e += 1) {
          const eye = eyes[e]!;
          const u = (qx - eye.cx) / (eye.rx * LID_WIDE);
          if (u <= -1 || u >= 1) continue;
          const tall = eye.ry * LID_TALL;
          const v = (qy - eye.cy) / tall;
          if (v <= -LID_REACH || v >= LID_REACH) continue;
          const closed = pose.blink[e] ?? 0;
          // The eye's opening at this column: its top, its bottom, and the
          // line the lids close to.
          const half = Math.sqrt(1 - u * u);
          const meet = MEET * half;
          const lid =
            closed >= 0
              ? -half + closed * (meet + half)
              : -half + 0.6 * closed * half;
          const under =
            closed >= 0
              ? half - closed * (half - meet)
              : half - 0.35 * closed * half;
          let from = v;
          // How firmly the line of the lashes is drawn: not at all on an
          // open eye, fully on one that is most of the way shut.
          const drawn = smooth(0.15, 0.7, closed) * Math.sqrt(half);
          if (v < lid) {
            // Upper lid: the skin just above the eye, stretched down over
            // it. The stretch dies away quickly, so the brow barely moves.
            from =
              v -
              (lid + half) * ((v + LID_REACH) / (lid + LID_REACH)) ** LID_CURVE;
            const above = lid - v;
            cover = closed > 0 ? smooth(-half - 0.35, -half, v) : 0;
            lidOf = e;
            shade =
              (1 - 0.5 * drawn * Math.exp(-((above / LASH) ** 2))) *
              (1 - 0.1 * drawn * Math.exp(-above / 0.5));
          } else if (v > under) {
            // Lower lid: the skin below, stretched up.
            from =
              v +
              (half - under) *
                ((LID_REACH - v) / (LID_REACH - under)) ** LID_CURVE;
            shade = 1 - 0.3 * drawn * Math.exp(-(((v - under) / LASH) ** 2));
            cover = closed > 0 ? 1 - smooth(half, half + 0.25, v) : 0;
            lidOf = e;
          } else {
            if (closed < 0) {
              // Wide eyes: the eye itself is stretched to fill the opening.
              from =
                v < meet
                  ? meet + ((v - meet) * (-half - meet)) / (lid - meet)
                  : meet + ((v - meet) * (half - meet)) / (under - meet);
            }
            // The gaze: the iris slides in one piece and the white of the
            // eye around it takes up the slack.
            const far = Math.hypot(u * LID_WIDE, from * LID_TALL);
            if (far < 1) {
              const hold = 1 - smooth(0.35, 1, far);
              qx -= pose.gazeX * 0.3 * eye.rx * hold;
              from -= (pose.gazeY * 0.22 * hold) / LID_TALL;
            }
          }
          qy = eye.cy + from * tall;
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
        const alpha =
          source[a + 3]! * wa +
          source[b + 3]! * wb +
          source[c + 3]! * wc +
          source[d + 3]! * wd;
        if (alpha < 0.5) {
          out[o] = 0;
          out[o + 1] = 0;
          out[o + 2] = 0;
          out[o + 3] = 0;
          continue;
        }
        const scale = 255 / alpha;
        let red =
          (source[a]! * wa +
            source[b]! * wb +
            source[c]! * wc +
            source[d]! * wd) *
          scale;
        let green =
          (source[a + 1]! * wa +
            source[b + 1]! * wb +
            source[c + 1]! * wc +
            source[d + 1]! * wd) *
          scale;
        let blue =
          (source[a + 2]! * wa +
            source[b + 2]! * wb +
            source[c + 2]! * wc +
            source[d + 2]! * wd) *
          scale;
        if (cover > 0) {
          // An eyelid is skin: where the stretch pulled in something else
          // (a brow, a fringe, the frame of a pair of glasses), use the
          // colour of the skin around the eye instead.
          const skin = skins[lidOf]!;
          const off =
            (Math.abs(red - skin[0]) +
              Math.abs(green - skin[1]) +
              Math.abs(blue - skin[2])) /
            765;
          const mix = cover * smooth(0.05, 0.16, off);
          red += (skin[0] - red) * mix;
          green += (skin[1] - green) * mix;
          blue += (skin[2] - blue) * mix;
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
