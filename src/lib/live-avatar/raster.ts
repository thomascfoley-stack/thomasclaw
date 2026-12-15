import type { Outline } from "./outline";

// Lines sampled per row of pixels when an outline is filled in.
const LINES = 4;

// How much of every pixel an outline covers, 0 to 1, on a square of `size`.
export function fillOutline(outline: Outline, size: number): Float32Array {
  const cover = new Float32Array(size * size);
  const crossings: number[] = [];
  for (let line = 0; line < size * LINES; line += 1) {
    const y = (line + 0.5) / LINES;
    const row = Math.floor(line / LINES) * size;
    crossings.length = 0;
    for (const ring of outline) {
      const count = ring.length;
      for (let i = 0; i + 1 < count; i += 2) {
        const y0 = ring[i + 1]! * size;
        const y1 = ring[(i + 3) % count]! * size;
        if (y0 <= y === y1 <= y) continue;
        const x0 = ring[i]! * size;
        const x1 = ring[(i + 2) % count]! * size;
        crossings.push(x0 + ((y - y0) / (y1 - y0)) * (x1 - x0));
      }
    }
    crossings.sort((a, b) => a - b);
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const from = Math.max(0, crossings[i]!);
      const to = Math.min(size, crossings[i + 1]!);
      for (let x = Math.floor(from); x < to; x += 1) {
        const part = Math.min(to, x + 1) - Math.max(from, x);
        cover[row + x]! += part / LINES;
      }
    }
  }
  return cover;
}

// How far every pixel is from the nearest one where `target` is true, in
// pixels, give or take a few percent.
export function distanceTo(
  target: (i: number) => boolean,
  w: number,
  h: number,
): Float32Array {
  const far = new Float32Array(w * h);
  for (let i = 0; i < far.length; i += 1) far[i] = target(i) ? 0 : 1e6;
  const pass = (x: number, y: number, by: 1 | -1) => {
    const i = y * w + x;
    let least = far[i]!;
    const beside = x - by;
    const above = y - by;
    if (beside >= 0 && beside < w) least = Math.min(least, far[i - by]! + 1);
    if (above >= 0 && above < h) {
      const j = above * w;
      least = Math.min(least, far[j + x]! + 1);
      if (x > 0) least = Math.min(least, far[j + x - 1]! + Math.SQRT2);
      if (x < w - 1) least = Math.min(least, far[j + x + 1]! + Math.SQRT2);
    }
    far[i] = least;
  };
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) pass(x, y, 1);
  for (let y = h - 1; y >= 0; y -= 1)
    for (let x = w - 1; x >= 0; x -= 1) pass(x, y, -1);
  return far;
}

// Softens a map by averaging over a box `radius` pixels each way, twice.
export function soften(
  map: Float32Array,
  w: number,
  h: number,
  radius: number,
): Float32Array {
  const reach = Math.max(1, Math.round(radius));
  const sweep = (from: Float32Array, n: number, lines: number) => {
    // Reads along rows and writes along columns, so two sweeps do both ways.
    const to = new Float32Array(from.length);
    for (let line = 0; line < lines; line += 1) {
      const start = line * n;
      let sum = 0;
      for (let k = -reach; k <= reach; k += 1)
        sum += from[start + Math.min(n - 1, Math.max(0, k))]!;
      for (let k = 0; k < n; k += 1) {
        to[k * lines + line] = sum / (2 * reach + 1);
        sum +=
          from[start + Math.min(n - 1, k + reach + 1)]! -
          from[start + Math.max(0, k - reach)]!;
      }
    }
    return to;
  };
  const once = (from: Float32Array) => sweep(sweep(from, w, h), h, w);
  return once(once(map));
}

// Invents the missing pixels of an RGBA picture from the known ones around
// them: exact next to what is known, ever smoother further in.
export function fillGaps(
  colour: Float32Array,
  known: Uint8Array,
  w: number,
  h: number,
): void {
  if (w * h === 1 || !known.includes(0)) return;
  const cw = Math.ceil(w / 2);
  const ch = Math.ceil(h / 2);
  const coarse = new Float32Array(cw * ch * 4);
  const seen = new Uint8Array(cw * ch);
  const count = new Uint8Array(cw * ch);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (!known[i]) continue;
      const c = (y >> 1) * cw + (x >> 1);
      count[c]! += 1;
      seen[c] = 1;
      for (let k = 0; k < 4; k += 1) coarse[c * 4 + k]! += colour[i * 4 + k]!;
    }
  }
  if (!seen.includes(1)) return;
  for (let c = 0; c < count.length; c += 1) {
    if (count[c])
      for (let k = 0; k < 4; k += 1) coarse[c * 4 + k]! /= count[c]!;
  }
  fillGaps(coarse, seen, cw, ch);
  for (let y = 0; y < h; y += 1) {
    const fy = Math.min(ch - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(ch - 1, y0 + 1);
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (known[i]) continue;
      const fx = Math.min(cw - 1, Math.max(0, (x + 0.5) / 2 - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(cw - 1, x0 + 1);
      for (let k = 0; k < 4; k += 1) {
        const top =
          coarse[(y0 * cw + x0) * 4 + k]! * (1 - fx + x0) +
          coarse[(y0 * cw + x1) * 4 + k]! * (fx - x0);
        const bottom =
          coarse[(y1 * cw + x0) * 4 + k]! * (1 - fx + x0) +
          coarse[(y1 * cw + x1) * 4 + k]! * (fx - x0);
        colour[i * 4 + k] = top * (1 - fy + y0) + bottom * (fy - y0);
      }
    }
  }
}
