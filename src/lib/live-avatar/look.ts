// A square picture: RGBA, row by row.
export interface Picture {
  pixels: Uint8ClampedArray;
  side: number;
}

// Numbers that make up a cell's colour.
export const DEPTH = 4;

// Colours as the eye sorts them: shading counts for less than hue, and
// see-through is a colour of its own. One
// set of `DEPTH` numbers for every cell of a window on the picture.
export function lookOf(
  { pixels, side }: Picture,
  x0: number,
  y0: number,
  w: number,
  h: number,
  step: number,
) {
  const look = new Float32Array(w * h * DEPTH);
  for (let row = 0; row < h; row += 1) {
    for (let col = 0; col < w; col += 1) {
      const left = Math.round(x0 + col * step);
      const top = Math.round(y0 + row * step);
      const right = Math.max(left + 1, Math.round(x0 + (col + 1) * step));
      const bottom = Math.max(top + 1, Math.round(y0 + (row + 1) * step));
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      let count = 0;
      for (let y = top; y < bottom; y += 1) {
        for (let x = left; x < right; x += 1) {
          count += 1;
          if (x < 0 || y < 0 || x >= side || y >= side) continue;
          const i = (y * side + x) * 4;
          const solid = pixels[i + 3]! / 255;
          red += pixels[i]! * solid;
          green += pixels[i + 1]! * solid;
          blue += pixels[i + 2]! * solid;
          alpha += solid;
        }
      }
      const clear = (1 - alpha / count) * 128;
      red = red / count + clear;
      green = green / count + clear;
      blue = blue / count + clear;
      const light = 0.3 * red + 0.59 * green + 0.11 * blue;
      const cell = (row * w + col) * DEPTH;
      look[cell] = 0.7 * light;
      look[cell + 1] = red - light;
      look[cell + 2] = blue - light;
      look[cell + 3] = (alpha / count) * 160;
    }
  }
  return look;
}

// How much the colour has to change over an edge for half marks.
const FAINT = 13;

// How clear an edge runs between two places on the picture, 0 to 1. `read`
// gives one of the numbers of the colour at a place.
export function edgeBetween(
  read: (x: number, y: number, k: number) => number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
) {
  let change = 0;
  for (let k = 0; k < DEPTH; k += 1)
    change += (read(ax, ay, k) - read(bx, by, k)) ** 2;
  return change / (change + FAINT * FAINT);
}

// Reads a window made by `lookOf` at any place on the picture.
export function readerOf(
  look: Float32Array,
  x0: number,
  y0: number,
  w: number,
  h: number,
  step: number,
) {
  return (x: number, y: number, k: number) => {
    const u = Math.min(w - 1.001, Math.max(0, (x - x0) / step - 0.5));
    const v = Math.min(h - 1.001, Math.max(0, (y - y0) / step - 0.5));
    const col = Math.floor(u);
    const row = Math.floor(v);
    const a = (row * w + col) * DEPTH + k;
    const tx = u - col;
    const ty = v - row;
    return (
      (look[a]! * (1 - tx) + look[a + DEPTH]! * tx) * (1 - ty) +
      (look[a + w * DEPTH]! * (1 - tx) + look[a + (w + 1) * DEPTH]! * tx) * ty
    );
  };
}
