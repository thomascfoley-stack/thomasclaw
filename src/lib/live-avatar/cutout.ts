import { fillOutline } from "./raster";
import type { AvatarRig, Oval } from "./rig";

export type Rgb = [number, number, number];

// A head lifted out of its picture: RGBA of the same size with everything
// else see-through, and the box that holds it, in pixels.
export interface Cutout {
  pixels: Uint8ClampedArray;
  box: { x0: number; y0: number; x1: number; y1: number };
  // How far down the picture its chin is, 0 to 1.
  chin: number;
  // False when the background was too busy to tell from the character, and
  // the head was cut along its oval instead.
  clean: boolean;
}

// How far a colour may be from the background and still be part of it, and
// where it surely isn't any more.
const SAME = 20;
const OTHER = 46;
// A background whose edges stray further than this from a smooth wash of
// colour is a scene, not a backdrop.
const BUSY = 16;
// How much of the picture's bottom is left out when reading the background:
// the shoulders stand there.
const SHOULDERS = 0.45;
// The middle of the head's oval, which is never backdrop, whatever its colour.
const CORE = 0.7;
// How often the backdrop is read again from what was found of it.
const ROUNDS = 3;

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
const apartBy = (a: Rgb, b: Rgb) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const luma = (r: number, g: number, b: number) => 0.3 * r + 0.59 * g + 0.11 * b;

// A wash of colour as a polynomial: plain at first, then with room for the
// glow a studio backdrop has behind the head.
function terms(u: number, v: number, fine: boolean) {
  const plain = [1, u, v, u * u, v * v, u * v];
  if (!fine) return plain;
  const uu = u * u;
  const vv = v * v;
  return [
    ...plain,
    uu * u,
    vv * v,
    uu * v,
    u * vv,
    uu * uu,
    vv * vv,
    uu * vv,
    uu * u * v,
    vv * v * u,
  ];
}

interface Wash {
  fit: number[][];
  fine: boolean;
}

// Least squares through normal equations; small enough to solve by hand.
function solve(rows: number[][], values: number[]): number[] {
  const n = rows[0]?.length ?? 0;
  const m = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) =>
      rows.reduce(
        (sum, row, k) => sum + row[i]! * (j < n ? row[j]! : values[k]!),
        i === j ? 1e-6 : 0,
      ),
    ),
  );
  for (let i = 0; i < n; i += 1) {
    let best = i;
    for (let r = i + 1; r < n; r += 1)
      if (Math.abs(m[r]![i]!) > Math.abs(m[best]![i]!)) best = r;
    [m[i], m[best]] = [m[best]!, m[i]!];
    for (let r = 0; r < n; r += 1) {
      if (r === i) continue;
      const by = m[r]![i]! / m[i]![i]!;
      for (let c = i; c <= n; c += 1) m[r]![c]! -= by * m[i]![c]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

// The backdrop as a smooth wash of colour, read off the picture's top and
// sides, or null when there is no such backdrop.
function backdropOf(pixels: Uint8ClampedArray, size: number): Wash | null {
  const at: [number, number][] = [];
  const step = Math.max(1, Math.round(size / 64));
  const wash = (u: number, v: number) => terms(u, v, false);
  for (let k = 0; k < size; k += step) {
    at.push([k, 1]);
    if (k < size * (1 - SHOULDERS)) at.push([1, k], [size - 2, k]);
  }
  let kept = at;
  let fit: number[][] = [];
  const off = ([x, y]: [number, number]) => {
    const t = wash(x / size, y / size);
    const i = (y * size + x) * 4;
    return Math.hypot(
      ...fit.map(
        (f, k) => f.reduce((s, c, j) => s + c * t[j]!, 0) - pixels[i + k]!,
      ),
    );
  };
  for (let round = 0; round < 4; round += 1) {
    const rows = kept.map(([x, y]) => wash(x / size, y / size));
    fit = [0, 1, 2].map((k) =>
      solve(
        rows,
        kept.map(([x, y]) => pixels[(y * size + x) * 4 + k]!),
      ),
    );
    const apart = kept.map(off).sort((a, b) => a - b);
    const usual = apart[Math.floor(apart.length / 2)]!;
    const next = at.filter((p) => off(p) <= Math.max(8, usual * 2.5));
    if (next.length < at.length * 0.5) return null;
    kept = next;
  }
  const spread =
    kept.reduce((sum, p) => sum + off(p), 0) / Math.max(1, kept.length);
  if (spread > BUSY) return null;
  return { fit, fine: false };
}

// How much of every pixel belongs to the character, 0 to 1: what the
// backdrop doesn't reach from the picture's edge.
function figureOf(pixels: Uint8ClampedArray, size: number) {
  const count = size * size;
  const cover = new Float32Array(count).fill(1);
  let clear = 0;
  for (let i = 0; i < count; i += 1) if (pixels[i * 4 + 3]! < 128) clear += 1;
  if (clear > count * 0.04) {
    for (let i = 0; i < count; i += 1) cover[i] = pixels[i * 4 + 3]! / 255;
    return cover;
  }
  let wash = backdropOf(pixels, size);
  if (!wash) return null;
  // What was found so far says more about the backdrop than its edges did:
  // read it again from there, so a glow behind the head goes with it.
  let found = flood(pixels, size, wash);
  for (let round = 0; round < ROUNDS; round += 1) {
    wash = washOf(pixels, size, found) ?? wash;
    found = flood(pixels, size, wash);
  }
  return found;
}

// The wash of colour that fits everything already known to be backdrop.
function washOf(
  pixels: Uint8ClampedArray,
  size: number,
  cover: Float32Array,
): Wash | null {
  const step = Math.max(1, Math.round(size / 48));
  const rows: number[][] = [];
  const at: number[] = [];
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const i = y * size + x;
      if (cover[i]! > 0.2) continue;
      rows.push(terms(x / size, y / size, true));
      at.push(i * 4);
    }
  }
  if (rows.length < 60) return null;
  return {
    fine: true,
    fit: [0, 1, 2].map((k) =>
      solve(
        rows,
        at.map((i) => pixels[i + k]!),
      ),
    ),
  };
}

// 0 wherever the backdrop reaches from the picture's edge, 1 on the figure
// and something between along its outline.
function flood(
  pixels: Uint8ClampedArray,
  size: number,
  { fit, fine }: Wash,
): Float32Array {
  const count = size * size;
  const cover = new Float32Array(count).fill(1);
  const apart = new Float32Array(count);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const t = terms(x / size, y / size, fine);
      const i = y * size + x;
      let sum = 0;
      for (let k = 0; k < 3; k += 1) {
        const f = fit[k]!;
        let v = -pixels[i * 4 + k]!;
        for (let j = 0; j < f.length; j += 1) v += f[j]! * t[j]!;
        sum += v * v;
      }
      apart[i] = Math.sqrt(sum);
    }
  }
  const queue: number[] = [];
  const reach = (i: number) => {
    if (cover[i] !== 1) return;
    const far = apart[i]!;
    if (far >= OTHER) return;
    cover[i] = clamp((far - SAME) / (OTHER - SAME), 0, 0.999);
    if (far < (SAME + OTHER) / 2) queue.push(i);
  };
  for (let k = 0; k < size; k += 1) {
    reach(k);
    reach(k * size);
    reach(k * size + size - 1);
  }
  while (queue.length) {
    const i = queue.pop()!;
    const x = i % size;
    if (x > 0) reach(i - 1);
    if (x < size - 1) reach(i + 1);
    if (i >= size) reach(i - size);
    if (i < count - size) reach(i + size);
  }
  return cover;
}

const inside = (at: Oval, grow: number, u: number, v: number) =>
  Math.hypot((u - at.cx) / (at.rx * grow), (v - at.cy) / (at.ry * grow));

// Where the head ends: the bottom of its oval, or higher when the skin under
// the mouth stops well before that, at a collar or a dress.
function chinOf(pixels: Uint8ClampedArray, size: number, rig: AvatarRig) {
  const { head, eyes, mouth } = rig;
  const bottom = Math.min(1, head.cy + head.ry);
  if (!mouth || !eyes.length) return bottom;
  const eyeLine = eyes.reduce((sum, eye) => sum + eye.cy, 0) / eyes.length;
  const start = mouth.cy + mouth.ry + 0.01;
  const least = mouth.cy + 0.45 * (mouth.cy - eyeLine);
  const at = (v: number): Rgb => {
    const y = Math.min(size - 1, Math.floor(v * size));
    const sum: Rgb = [0, 0, 0];
    for (let dx = -1; dx <= 1; dx += 1) {
      const x = clamp(Math.floor(mouth.cx * size) + dx, 0, size - 1);
      for (let k = 0; k < 3; k += 1)
        sum[k]! += pixels[(y * size + x) * 4 + k]! / 3;
    }
    return sum;
  };
  const skin = at(start);
  let other = 0;
  for (let v = start; v < bottom; v += 1 / size) {
    other = apartBy(at(v), skin) > 70 && v > least ? other + 1 : 0;
    if (other >= size * 0.03) return v - other / size;
  }
  return bottom;
}

// Cuts the head, with its hair, ears, hat or horns, out of a picture: the
// character without its backdrop and without its shoulders. A picture with
// no plain backdrop is cut along the head's oval and the parts that sway.
export function cutHead(
  pixels: Uint8ClampedArray,
  size: number,
  rig: AvatarRig,
): Cutout {
  const { head } = rig;
  const chin = chinOf(pixels, size, rig);
  const middle = Math.min(head.cy, chin - 0.6 * head.ry);
  const figure = figureOf(pixels, size);
  // Hair and ears hang from the head; a scarf or an arm below the chin is
  // the body's.
  const parts = rig.sways.filter((sway) => !sway.hand && sway.cy < chin);
  const drawn = head.outline ? fillOutline(head.outline, size) : null;
  const soft = 3 / size;
  const keep = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const far = inside(head, 1, u, v);
      const face = Math.max(
        clamp((1 - far) / 0.06 + 0.5, 0, 1),
        drawn?.[i] ?? 0,
      );
      const part = parts.some((sway) => inside(sway, 1.3, u, v) < 1);
      if (!figure) {
        keep[i] = part ? Math.max(face, 0.999) : face;
        continue;
      }
      // Above the cheeks everything on the figure is head; below them the
      // cut follows the jaw.
      const low = clamp((v - middle) / (chin - middle), 0, 2);
      const across = Math.abs(u - head.cx) / (head.rx * 1.35);
      const jaw = low <= 0 ? 0 : across ** 3 + low ** 3;
      const shape =
        low <= 0 || (part && v < chin)
          ? 1
          : clamp((1 - jaw) / (soft * 8) + 0.5, 0, 1);
      keep[i] = Math.min(shape, far < CORE && v < chin ? 1 : figure[i]!);
    }
  }
  attached(keep, size, head);
  return lift(pixels, size, keep, chin, figure !== null);
}

// The picture with only what is kept of it, and the box around that.
function lift(
  pixels: Uint8ClampedArray,
  size: number,
  keep: Float32Array,
  chin: number,
  clean: boolean,
): Cutout {
  const out = new Uint8ClampedArray(pixels);
  const box = { x0: size, y0: size, x1: 0, y1: 0 };
  for (let i = 0; i < keep.length; i += 1) {
    const alpha = pixels[i * 4 + 3]! * keep[i]!;
    out[i * 4 + 3] = alpha;
    if (alpha < 96) continue;
    const x = i % size;
    const y = (i - x) / size;
    box.x0 = Math.min(box.x0, x);
    box.x1 = Math.max(box.x1, x + 1);
    box.y0 = Math.min(box.y0, y);
    box.y1 = Math.max(box.y1, y + 1);
  }
  return { pixels: out, box, chin, clean };
}

// Drops whatever isn't joined to the head: a floating prop, a speck.
function attached(keep: Float32Array, size: number, head: Oval) {
  const seen = new Uint8Array(keep.length);
  const start =
    Math.floor(clamp(head.cy, 0, 0.999) * size) * size +
    Math.floor(clamp(head.cx, 0, 0.999) * size);
  const queue = [start];
  seen[start] = 1;
  while (queue.length) {
    const i = queue.pop()!;
    const x = i % size;
    for (const j of [
      x > 0 ? i - 1 : -1,
      x < size - 1 ? i + 1 : -1,
      i - size,
      i + size,
    ]) {
      if (j < 0 || j >= keep.length || seen[j] || keep[j]! < 0.15) continue;
      seen[j] = 1;
      queue.push(j);
    }
  }
  for (let i = 0; i < keep.length; i += 1) if (!seen[i]) keep[i] = 0;
}

// Lifts the whole character out of its picture, body and all, or null when
// there is no telling it from the background.
export function cutFigure(
  pixels: Uint8ClampedArray,
  size: number,
  rig: AvatarRig,
): Cutout | null {
  const figure = figureOf(pixels, size);
  if (!figure) return null;
  const keep = figure.map((cover, i) => {
    const u = ((i % size) + 0.5) / size;
    const v = (Math.floor(i / size) + 0.5) / size;
    return inside(rig.head, 1, u, v) < CORE ? 1 : cover;
  });
  attached(keep, size, rig.head);
  return lift(pixels, size, keep, chinOf(pixels, size, rig), true);
}

// Whether the picture shows a body the character can stand on by itself:
// two feet of about one size at its foot, or so much body that the head is
// only the top of it, as with a long dress. A bust has neither.
export function standsAlone(
  { pixels, box, chin }: Cutout,
  size: number,
): boolean {
  if (box.y1 / size - chin < 0.1) return false;
  if (chin < 0.4) return true;
  for (let y = box.y1 - 1; y > box.y1 - 0.05 * size; y -= 1) {
    const runs: number[] = [];
    let run = 0;
    for (let x = 0; x <= size; x += 1) {
      if (x < size && pixels[(y * size + x) * 4 + 3]! > 128) run += 1;
      else {
        if (run > 0.05 * size) runs.push(run);
        run = 0;
      }
    }
    const [a = 0, b = 0] = runs;
    if (
      runs.length === 2 &&
      Math.min(a, b) > 0.14 * size &&
      Math.max(a, b) < 2 * Math.min(a, b)
    ) {
      return true;
    }
  }
  return false;
}

// Which way it looks, -1 (left) to 1 (right) and 0 straight at you: how far
// its face is off the middle of its head.
export function facingOf({ head, eyes, mouth, nose }: AvatarRig): number {
  const parts = [...eyes, ...(mouth ? [mouth] : []), ...(nose ? [nose] : [])];
  if (!parts.length) return 0;
  const middle = parts.reduce((sum, part) => sum + part.cx, 0) / parts.length;
  return clamp((middle - head.cx) / head.rx, -1, 1);
}

// The skin between the eyes and the mouth.
function skinOf(pixels: Uint8ClampedArray, size: number, rig: AvatarRig) {
  const { head, eyes, mouth } = rig;
  const from = eyes.length
    ? Math.max(...eyes.map((eye) => eye.cy + eye.ry))
    : head.cy;
  const to = Math.max(
    from + 0.04,
    mouth ? mouth.cy - mouth.ry : head.cy + 0.4 * head.ry,
  );
  return mainColours(
    pixels,
    size,
    (u, v) => v > from && v < to && Math.abs(u - head.cx) < head.rx * 0.6,
  )[0]?.colour;
}

// The same head from behind: the face covered with what grows beside it
// (hair, a hood, or bare skin), rounded off towards the sides. A hat, horns
// and ears stay as they are, and so does the body below the chin.
export function backOfHead(
  cut: Cutout,
  size: number,
  rig: AvatarRig,
): Uint8ClampedArray {
  const { head, eyes } = rig;
  const out = new Uint8ClampedArray(cut.pixels);
  const skin = skinOf(cut.pixels, size, rig);
  const eyeLine = eyes.length
    ? eyes.reduce((sum, eye) => sum + eye.cy, 0) / eyes.length
    : head.cy;
  const brow = eyes.length
    ? Math.min(...eyes.map((eye) => eye.cy - 1.3 * eye.ry))
    : head.cy - 0.2 * head.ry;
  const beside = mainColours(cut.pixels, size, (u, v) => {
    const across = Math.abs(u - head.cx) / head.rx;
    return (
      across > 0.72 && across < 1.1 && Math.abs(v - eyeLine) < 0.3 * head.ry
    );
  });
  const main =
    beside.find((c) => c.share > 0.2 && skin && apartBy(c.colour, skin) > 60) ??
    beside[0];
  const colour = main?.colour ?? skin;
  if (!colour) return out;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = (y * size + x) * 4;
      if (out[i + 3] === 0) continue;
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const far = inside(head, 1, u, v);
      const low = v > head.cy && Math.abs(u - head.cx) < head.rx;
      const round = low ? 1 : clamp((1.04 - far) / 0.16, 0, 1);
      // Over the brow only a bare forehead goes; a fringe or a cap stays.
      const bare =
        skin && v > brow - 0.9 * head.ry
          ? clamp(
              1.6 - apartBy([out[i]!, out[i + 1]!, out[i + 2]!], skin) / 45,
              0,
              1,
            )
          : 0;
      const over =
        round *
        clamp((cut.chin - v) / (0.12 * head.ry) + 0.5, 0, 1) *
        Math.max(bare, clamp((v - brow) / (0.12 * head.ry) + 1, 0, 1));
      if (over === 0) continue;
      const lit =
        1.08 -
        0.3 * clamp(far, 0, 1.1) ** 2 -
        0.12 * clamp((v - head.cy) / head.ry, -1, 1);
      for (let k = 0; k < 3; k += 1)
        out[i + k] = out[i + k]! * (1 - over) + colour[k]! * lit * over;
    }
  }
  return out;
}

export interface Clothes {
  skin: Rgb;
  shirt: Rgb;
  trousers: Rgb;
}

const darker = (c: Rgb, by: number): Rgb => [c[0] * by, c[1] * by, c[2] * by];

// What the character wears, read off its picture: what covers most of it
// below the chin, skin aside, and a darker second colour for the trousers.
// When the picture ends at the chin it dresses in its own brightest colours.
export function clothesOf(
  pixels: Uint8ClampedArray,
  size: number,
  rig: AvatarRig,
): Clothes | null {
  const { head } = rig;
  const skin = skinOf(pixels, size, rig);
  if (!skin) return null;
  const figure = figureOf(pixels, size);
  if (!figure) return null;
  const chin = chinOf(pixels, size, rig);
  let body = 0;
  const below = mainColours(pixels, size, (u, v, i) => {
    const on =
      v > chin + 0.03 &&
      Math.abs(u - head.cx) < head.rx * 1.3 &&
      figure[i]! > 0.95;
    if (on) body += 1;
    return on;
  });
  if (body > 0.04 * size * size) {
    const shirt =
      below.find((c) => c.share > 0.12 && apartBy(c.colour, skin) > 60) ??
      below[0];
    if (shirt) {
      const tone = luma(...shirt.colour);
      const second = below.find(
        (c) =>
          c !== shirt &&
          c.share > 0.1 &&
          luma(...c.colour) < tone - 20 &&
          apartBy(c.colour, shirt.colour) > 60,
      );
      return {
        skin,
        shirt: shirt.colour,
        trousers: second?.colour ?? darker(shirt.colour, 0.55),
      };
    }
  }
  const vivid = mainColours(pixels, size, (_u, _v, i) => figure[i]! > 0.95)
    .map((c) => {
      const high = Math.max(...c.colour);
      return {
        ...c,
        by: (c.share * (high - Math.min(...c.colour))) / (high + 1),
      };
    })
    .sort((a, b) => b.by - a.by);
  const shirt = vivid[0];
  if (!shirt) return null;
  const second = vivid.find(
    (c) =>
      c.share > 0.015 &&
      apartBy(c.colour, shirt.colour) > 90 &&
      apartBy(c.colour, skin) > 90 &&
      Math.max(...c.colour) - Math.min(...c.colour) > 60,
  );
  return {
    skin,
    shirt: shirt.colour,
    trousers: second?.colour ?? darker(shirt.colour, 0.55),
  };
}

// The colours that cover most of a region, largest first. Light and dark
// of one hue count as one colour; its tone is the region's usual one.
function mainColours(
  pixels: Uint8ClampedArray,
  size: number,
  within: (u: number, v: number, i: number) => boolean,
) {
  type Bin = { sum: Rgb; count: number };
  const bins = new Map<string, Bin>();
  let all = 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      if (pixels[i * 4 + 3]! < 200) continue;
      if (!within((x + 0.5) / size, (y + 0.5) / size, i)) continue;
      const c: Rgb = [pixels[i * 4]!, pixels[i * 4 + 1]!, pixels[i * 4 + 2]!];
      const high = Math.max(...c);
      const low = Math.min(...c);
      const grey = high - low < 28 || high < 42;
      let hue = 0;
      if (!grey) {
        const d = high - low;
        hue =
          high === c[0]
            ? ((c[1] - c[2]) / d + 6) % 6
            : high === c[1]
              ? (c[2] - c[0]) / d + 2
              : (c[0] - c[1]) / d + 4;
      }
      const key = grey
        ? `g${Math.floor(luma(...c) / 70)}`
        : `h${Math.round(hue * 2) % 12}`;
      const bin = bins.get(key) ?? { sum: [0, 0, 0], count: 0 };
      for (let k = 0; k < 3; k += 1) bin.sum[k]! += c[k]!;
      bin.count += 1;
      all += 1;
      bins.set(key, bin);
    }
  }
  return [...bins.values()]
    .sort((a, b) => b.count - a.count)
    .map(({ sum, count }) => ({
      colour: [sum[0] / count, sum[1] / count, sum[2] / count] as Rgb,
      share: count / all,
    }));
}
