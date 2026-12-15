import type { Picture } from "./look";
import type { Box } from "./outline";

// How far apart the darkest and the lightest of a part and what is around it
// should be, and the most that contrast is turned up to get there.
const RANGE = 225;
const MOST = 7;

const toneAt = (pixels: ArrayLike<number>, i: number) =>
  0.3 * pixels[i]! + 0.59 * pixels[i + 1]! + 0.11 * pixels[i + 2]!;

// A picture made `times` smaller, each pixel the average of the ones it
// stands for: grain and blocks even out, and a blurred edge is sharp again.
function shrink({ pixels, side }: Picture, times: number): Picture {
  if (times === 1) return { pixels, side };
  const small = Math.max(8, Math.round(side / times));
  const out = new Uint8ClampedArray(small * small * 4);
  const start = (k: number) => Math.round((k * side) / small);
  for (let y = 0; y < small; y += 1) {
    for (let x = 0; x < small; x += 1) {
      const sum = [0, 0, 0, 0];
      let count = 0;
      for (let v = start(y); v < start(y + 1); v += 1) {
        for (let u = start(x); u < start(x + 1); u += 1) {
          const i = (v * side + u) * 4;
          const solid = pixels[i + 3]!;
          for (let k = 0; k < 3; k += 1) sum[k]! += pixels[i + k]! * solid;
          sum[3]! += solid;
          count += 1;
        }
      }
      const at = (y * small + x) * 4;
      for (let k = 0; k < 3; k += 1)
        out[at + k] = sum[3]! > 0 ? sum[k]! / sum[3]! : 0;
      out[at + 3] = sum[3]! / count;
    }
  }
  return { pixels: out, side: small };
}

// The picture as it would be in good light around one part of it, the one in
// `box`, and `times` smaller. A dark, washed out or unevenly lit photo gets
// its contrast back there, whatever the rest of it looks like.
export function mendPicture(
  picture: Picture,
  box: Box,
  times: number,
): Picture {
  const small = shrink(picture, times);
  const { pixels, side } = small;
  const wide = Math.max(box.x1 - box.x0, 0.02);
  const tall = Math.max(box.y1 - box.y0, 0.02);
  const from = (low: number) => Math.max(0, Math.floor(low * side));
  const to = (high: number) => Math.min(side, Math.ceil(high * side));
  const tones: number[] = [];
  for (let y = from(box.y0 - tall / 2); y < to(box.y1 + tall / 2); y += 1) {
    for (let x = from(box.x0 - wide / 2); x < to(box.x1 + wide / 2); x += 1) {
      const i = (y * side + x) * 4;
      if (pixels[i + 3]! > 127) tones.push(toneAt(pixels, i));
    }
  }
  if (tones.length < 16) return small;
  tones.sort((a, b) => a - b);
  const low = tones[Math.floor(tones.length * 0.02)]!;
  const high = tones[Math.floor(tones.length * 0.98)]!;
  const gain = Math.min(MOST, RANGE / Math.max(1, high - low));
  if (gain < 1.1) return small;
  const middle = (low + high) / 2;
  return {
    side,
    pixels: pixels.map((value, i) =>
      i % 4 === 3 ? value : 128 + (value - middle) * gain,
    ),
  };
}
