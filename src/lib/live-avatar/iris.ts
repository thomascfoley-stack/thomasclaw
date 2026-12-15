import type { Eye } from "./eye";
import { hullOf } from "./outline";
import { distanceTo, fillGaps, fillOutline } from "./raster";
import { traceMask } from "./trace-mask";

// The irises of eyes that have white all around them, so they can look about
// without being stretched.
export interface Irises {
  // Which eyes these are.
  free: boolean[];
  // How much of each pixel is the iris of each eye, 0 to 1.
  covers: Float32Array[];
  // The picture with the irises painted over in the white of their eye.
  whites: Float32Array;
}

// How far from the white of the eye a colour has to be, 0 to 1.
const UNLIKE = 0.17;

// Which of an eye's pixels are unlike its white, the lightest quarter of it,
// and how light that is.
export function oddOf(source: Float32Array, size: number, cells: number[]) {
  const tone = (i: number) =>
    0.3 * source[i * 4]! +
    0.59 * source[i * 4 + 1]! +
    0.11 * source[i * 4 + 2]!;
  const light = [...cells].sort((a, b) => tone(b) - tone(a));
  const top = light.slice(0, Math.ceil(cells.length * 0.25));
  const white = [0, 1, 2].map(
    (k) => top.reduce((sum, i) => sum + source[i * 4 + k]!, 0) / top.length,
  );
  const odd = new Uint8Array(size * size);
  for (const i of cells) {
    let off = 0;
    for (let k = 0; k < 3; k += 1)
      off += Math.abs(source[i * 4 + k]! - white[k]!);
    if (off / 765 > UNLIKE) odd[i] = 1;
  }
  const lightness = 0.3 * white[0]! + 0.59 * white[1]! + 0.11 * white[2]!;
  return { odd, lightness };
}

// The largest connected patch of marked pixels that one of `starts` is in.
export function largestPatch(
  starts: number[],
  marked: Uint8Array,
  size: number,
) {
  const left = marked.slice();
  let best: number[] = [];
  for (const start of starts) {
    if (!left[start]) continue;
    const patch = [start];
    left[start] = 0;
    for (const i of patch) {
      for (const next of [i - 1, i + 1, i - size, i + size]) {
        if (!left[next]) continue;
        left[next] = 0;
        patch.push(next);
      }
    }
    if (patch.length > best.length) best = patch;
  }
  return best;
}

// The iris of one eye, as an outline, or null when it isn't in the clear:
// `inside` is how far each pixel is from the eye's edge.
function irisOf(source: Float32Array, size: number, inside: Float32Array) {
  const cells: number[] = [];
  inside.forEach((far, i) => {
    if (far > 1.5) cells.push(i);
  });
  if (cells.length < 60) return null;
  const { odd, lightness } = oddOf(source, size, cells);
  if (lightness < 140) return null;
  const best = largestPatch(cells, odd, size);
  if (best.length < cells.length * 0.05) return null;
  const mask = new Uint8Array(size * size);
  for (const i of best) mask[i] = 255;
  const traced = traceMask(mask, size);
  if (!traced) return null;
  const { hull, filled } = hullOf(traced);
  if (filled < 0.8) return null;
  const whole = fillOutline(hull, size);
  const edge = distanceTo((i) => whole[i]! < 0.5, size, size);
  let rim = 0;
  let held = 0;
  let area = 0;
  whole.forEach((part, i) => {
    if (part < 0.5) return;
    area += 1;
    if (edge[i]! > 1.2) return;
    rim += 1;
    if (inside[i]! < 2.6) held += 1;
  });
  return area < cells.length * 0.8 && held < rim * 0.12 ? whole : null;
}

// Cuts the irises out of the eyes whose edge is known. Null when there are
// none to cut out.
export function irisesOf(
  source: Float32Array,
  size: number,
  eyes: Eye[],
): Irises | null {
  const covers = eyes.map(() => new Float32Array(size * size));
  let whites: Float32Array | null = null;
  const free = eyes.map((eye, e) => {
    if (!eye.outline || eye.solid) return false;
    const lids = fillOutline(eye.outline, size);
    const inside = distanceTo((i) => lids[i]! < 0.5, size, size);
    const iris = irisOf(source, size, inside);
    if (!iris) return false;
    // A little of the white goes along, for a soft rim.
    const rim = Math.max(1.2, size * 0.006);
    const away = distanceTo((i) => iris[i]! >= 0.5, size, size);
    const known = Uint8Array.from(away, (far, i) =>
      far > rim && inside[i]! > 1 ? 1 : 0,
    );
    if (known.reduce((sum, on) => sum + on, 0) < 12) return false;
    const filled = source.slice();
    fillGaps(filled, known, size, size);
    whites ??= source.slice();
    for (let i = 0; i < away.length; i += 1) {
      if (away[i]! > rim) continue;
      whites.set(filled.subarray(i * 4, i * 4 + 4), i * 4);
      covers[e]![i] = Math.min(1, rim + 0.5 - away[i]!);
    }
    return true;
  });
  return whites && { free, covers, whites };
}
