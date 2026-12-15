import { boxOf, type Outline } from "./outline";
import { fillOutline } from "./raster";

// Where an outline starts and ends in each column of pixels it spans, in
// pixels down from the top of the picture. A dip or a hole is bridged.
export interface Columns {
  x0: number;
  top: Float32Array;
  bottom: Float32Array;
}

// How many columns each way a column is averaged with, so the shake of a
// hand-drawn line doesn't show.
const CALM = 2;

export function columnsOf(outline: Outline, size: number): Columns | null {
  const cover = fillOutline(outline, size);
  const box = boxOf(outline);
  const first = Math.max(0, Math.floor(box.x0 * size));
  const end = Math.min(size, Math.ceil(box.x1 * size));
  const tops: number[] = [];
  const bottoms: number[] = [];
  let x0 = first;
  for (let x = first; x < end; x += 1) {
    let top = -1;
    let bottom = -1;
    for (let y = 0; y < size; y += 1) {
      const part = cover[y * size + x]!;
      if (part < 0.04) continue;
      if (top < 0) top = y + 1 - part;
      bottom = y + part;
    }
    if (top < 0) {
      // Nothing here: a gap between two pieces carries on from the left.
      if (tops.length === 0) {
        x0 = x + 1;
        continue;
      }
      top = tops[tops.length - 1]!;
      bottom = bottoms[bottoms.length - 1]!;
    }
    tops.push(top);
    bottoms.push(bottom);
  }
  if (tops.length === 0) return null;
  const calm = (values: number[]) =>
    Float32Array.from(values, (_, i) => {
      const near = values.slice(Math.max(0, i - CALM), i + CALM + 1);
      return near.reduce((sum, value) => sum + value, 0) / near.length;
    });
  return { x0, top: calm(tops), bottom: calm(bottoms) };
}

// A column's value at any x, the ends carrying on sideways.
export function along(values: Float32Array, x0: number, x: number): number {
  const at = Math.min(values.length - 1, Math.max(0, x - x0));
  const i = Math.floor(at);
  const next = values[Math.min(values.length - 1, i + 1)]!;
  return values[i]! + (next - values[i]!) * (at - i);
}
