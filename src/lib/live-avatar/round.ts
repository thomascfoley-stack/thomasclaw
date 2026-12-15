import { edgeBetween, lookOf, readerOf, type Picture } from "./look";
import { boxOf, type Outline } from "./outline";
import { fillOutline } from "./raster";
import type { Hint } from "./snap";

// Rays cast around the middle of the piece, and places tried along each.
const RAYS = 180;
const PLACES = 150;
// The most cells along each side of the window that is looked at.
const CELLS = 360;
// What an edge costs for straying from the rough shape, and for not being
// as round as it.
const STRAY = 0.35;
const BEND = 260;
const MOST_BEND = 4;
// The cost of ending where something lies in front: less than a faint edge,
// more than a clear one.
const COVERED = 0.12;
const NEVER = 1e3;

export interface Rounded {
  outline: Outline;
  // How clear an edge it runs along, 0 to 1.
  clear: number;
  // How closely it agrees with the hint, 0 to 1.
  match: number;
}

// Finds the rim of a round piece, as an eye or a nose, by going around it
// once along the clearest edge near its rough shape. It minds no colours, so
// it also holds where the piece has the colour of what is next to it and only
// its shading tells them apart.
//
// `hint` is the piece's rough shape, or with `reach` (a fraction of the
// picture) a stroke inside it that the rim lies up to that far beyond.
// `front` marks what lies in front, where the piece ends without an edge of
// its own.
export function snapRound(
  picture: Picture,
  hint: Hint,
  reach: number | null,
  front: ArrayLike<number> | null = null,
): Rounded | null {
  const { side } = picture;
  const scale = side / hint.side;
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (let i = 0; i < hint.side * hint.side; i += 1) {
    if (!hint.mask[i] || front?.[i]) continue;
    sumX += i % hint.side;
    sumY += Math.floor(i / hint.side);
    count += 1;
  }
  if (count < 9) return null;
  const cx = (sumX / count + 0.5) * scale;
  const cy = (sumY / count + 0.5) * scale;
  const read = (map: ArrayLike<number>, x: number, y: number) =>
    x < 0 || y < 0 || x >= side || y >= side
      ? 0
      : map[Math.floor(y / scale) * hint.side + Math.floor(x / scale)];

  // How far the hint reaches along each ray, evened out a little, and the
  // stretch of it the rim is looked for in.
  const rays = Array.from({ length: RAYS }, (_, ray) => {
    const turn = (ray / RAYS) * Math.PI * 2;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    let far = 0;
    for (let r = 0; r < side * 1.5; r += scale / 2) {
      const x = cx + r * cos;
      const y = cy + r * sin;
      if (front && read(front, x, y)) break;
      if (read(hint.mask, x, y)) far = r;
    }
    return { cos, sin, far };
  });
  const spans = rays.map((_, ray) => {
    let sum = 0;
    for (let k = -4; k <= 4; k += 1) sum += rays[(ray + k + RAYS) % RAYS]!.far;
    return Math.max(2, sum / 9);
  });
  const widest = Math.max(...spans);
  // Around a rough shape the rim follows that shape. Around a stroke it is
  // some circle or other, that the stroke may cross in one line, so it can be
  // as far out everywhere as the stroke is long.
  const like = (ray: number) => (reach === null ? spans[ray]! : widest);
  const least = (ray: number) => (reach === null ? 0 : spans[ray]! * 0.9);
  const from = (ray: number) => (reach === null ? spans[ray]! * 0.62 : 1);
  const to = (ray: number) =>
    reach === null
      ? spans[ray]! * 1.4 + 2
      : widest * 1.3 + Math.min(reach * side, widest * 0.5);
  const out = Math.max(...spans.map((_, ray) => to(ray))) + 6;
  const x0 = Math.floor(cx - out);
  const y0 = Math.floor(cy - out);
  const step = Math.max(1, (2 * out) / CELLS);
  const w = Math.ceil((2 * out) / step) + 2;
  const look = lookOf(picture, x0, y0, w, w, step);
  const tint = readerOf(look, x0, y0, w, w, step);

  const cost = new Float32Array(RAYS * PLACES);
  const radius = (ray: number, place: number) =>
    from(ray) + ((to(ray) - from(ray)) * place) / (PLACES - 1);
  rays.forEach(({ cos, sin }, ray) => {
    const gap = Math.max(1.2 * step, 0.012 * widest);
    let covered = false;
    for (let place = 0; place < PLACES; place += 1) {
      const cell = ray * PLACES + place;
      const r = radius(ray, place);
      const x = cx + r * cos;
      const y = cy + r * sin;
      if (covered || r < least(ray)) {
        cost[cell] = NEVER;
        continue;
      }
      if (
        x < 0 ||
        y < 0 ||
        x >= side ||
        y >= side ||
        (front && read(front, x, y))
      ) {
        covered = true;
        cost[cell] = COVERED;
        continue;
      }
      const edge = edgeBetween(
        tint,
        x + gap * cos,
        y + gap * sin,
        x - gap * cos,
        y - gap * sin,
      );
      const stray = reach === null ? (r / spans[ray]! - 1) / 0.35 : 0;
      cost[cell] = 1 - edge + STRAY * stray * stray;
    }
  });

  // The cheapest way around, twice over, so that the second half of the
  // first lap and the first half of the second meet.
  const laps = RAYS * 2;
  const total = new Float32Array(laps * PLACES);
  const back = new Int8Array(laps * PLACES);
  for (let place = 0; place < PLACES; place += 1) total[place] = cost[place]!;
  for (let ray = 1; ray < laps; ray += 1) {
    const here = ray % RAYS;
    const before = (ray - 1) % RAYS;
    for (let place = 0; place < PLACES; place += 1) {
      const r = radius(here, place) / like(here);
      let best = Infinity;
      for (let by = -MOST_BEND; by <= MOST_BEND; by += 1) {
        const last = place + by;
        if (last < 0 || last >= PLACES) continue;
        const bend = r - radius(before, last) / like(before);
        const sum = total[(ray - 1) * PLACES + last]! + BEND * bend * bend;
        if (sum >= best) continue;
        best = sum;
        back[ray * PLACES + place] = by;
      }
      total[ray * PLACES + place] = best + cost[here * PLACES + place]!;
    }
  }
  const end = (laps - 1) * PLACES;
  let place = 0;
  for (let k = 1; k < PLACES; k += 1)
    if (total[end + k]! < total[end + place]!) place = k;
  const path = new Array<number>(RAYS).fill(0);
  for (let ray = laps - 1; ray > 0; ray -= 1) {
    if (ray >= RAYS / 2 && ray < RAYS * 1.5) path[ray % RAYS] = place;
    place += back[ray * PLACES + place]!;
  }

  // Where the edge is faint the path wavers, so it is drawn straight between
  // the places it is sure of.
  const sure = path.map((at, ray) => {
    const ends = at + 1 < PLACES && cost[ray * PLACES + at + 1] === NEVER;
    return ends ? 0.5 : Math.max(0, 1 - cost[ray * PLACES + at]!) ** 3;
  });
  const first = path.map((at, ray) => radius(ray, at) / like(ray));
  let round = first;
  for (let pass = 0; pass < 60; pass += 1) {
    const now = round;
    round = now.map((_, ray) => {
      const beside =
        (now[(ray + 1) % RAYS]! + now[(ray + RAYS - 1) % RAYS]!) / 2;
      const weight = 3 * sure[ray]!;
      return (first[ray]! * weight + beside) / (weight + 1);
    });
  }

  let clear = 0;
  let open = 0;
  let shared = 0;
  let either = 0;
  const ring = rays.flatMap(({ cos, sin, far }, ray) => {
    const at = path[ray]!;
    const r = round[ray]! * like(ray);
    const x = cx + r * cos;
    const y = cy + r * sin;
    const ends = at + 1 < PLACES && cost[ray * PLACES + at + 1] === NEVER;
    if (!ends) {
      const stray = reach === null ? (r / spans[ray]! - 1) / 0.35 : 0;
      clear += 1 - cost[ray * PLACES + at]! + STRAY * stray * stray;
      open += 1;
    }
    const least = Math.min(r, far);
    const most = Math.max(r, far);
    shared += least * least;
    either += most * most;
    return [x / side, y / side];
  });
  if (open < RAYS * 0.2) return null;
  return {
    outline: [ring.map((value) => Math.min(1, Math.max(0, value)))],
    clear: clear / open,
    match: shared / either,
  };
}

// How clear an edge an outline runs along, 0 to 1, leaving out where it meets
// the edge of the picture or something in front.
export function clearOf(
  { pixels, side }: Picture,
  outline: Outline,
  front: { mask: ArrayLike<number>; side: number } | null = null,
): number {
  const box = boxOf(outline);
  const wide = Math.max(box.x1 - box.x0, box.y1 - box.y0) * side;
  const gap = Math.max(1.2, 0.006 * wide);
  const x0 = Math.floor(box.x0 * side - gap) - 2;
  const y0 = Math.floor(box.y0 * side - gap) - 2;
  const w = Math.ceil(box.x1 * side + gap) + 3 - x0;
  const h = Math.ceil(box.y1 * side + gap) + 3 - y0;
  const tint = readerOf(
    lookOf({ pixels, side }, x0, y0, w, h, 1),
    x0,
    y0,
    w,
    h,
    1,
  );
  const covered = (x: number, y: number) => {
    if (x < gap || y < gap || x >= side - gap || y >= side - gap) return true;
    if (!front) return false;
    const scale = front.side / side;
    const at = Math.floor(y * scale) * front.side + Math.floor(x * scale);
    return !!front.mask[at];
  };
  let clear = 0;
  let count = 0;
  for (const ring of outline) {
    for (let i = 0; i + 1 < ring.length; i += 2) {
      const ax = ring[i]! * side;
      const ay = ring[i + 1]! * side;
      const bx = ring[(i + 2) % ring.length]! * side;
      const by = ring[(i + 3) % ring.length]! * side;
      const length = Math.hypot(bx - ax, by - ay);
      if (length < 1e-6) continue;
      const nx = ((by - ay) / length) * gap;
      const ny = ((ax - bx) / length) * gap;
      for (let along = 0.5; along < length; along += 1) {
        const x = ax + ((bx - ax) * along) / length;
        const y = ay + ((by - ay) * along) / length;
        if (covered(x + nx, y + ny) || covered(x - nx, y - ny)) continue;
        clear += edgeBetween(tint, x + nx, y + ny, x - nx, y - ny);
        count += 1;
      }
    }
  }
  return count > 0 ? clear / count : 0;
}

// How much of an eye's outline has something lighter than both the eye and the
// skin around it just outside, 0 to 1. That is the white of the eye, so an
// outline that has much of it has stopped at the iris. `skip` marks what isn't
// looked at: other eyes, and what lies in front.
export function whiteLeftOut(
  { pixels, side }: Picture,
  outline: Outline,
  skip: { mask: ArrayLike<number>; side: number },
): number {
  const cover = fillOutline(outline, side);
  const box = boxOf(outline);
  const gap = 0.05 * Math.max(box.x1 - box.x0, box.y1 - box.y0) * side + 1;
  const at = (x: number, y: number) =>
    x < 0 || y < 0 || x >= side || y >= side
      ? -1
      : Math.floor(y) * side + Math.floor(x);
  const pairs: { inner: number; outer: number }[] = [];
  let count = 0;
  for (const ring of outline) {
    for (let i = 0; i + 1 < ring.length; i += 2) {
      const ax = ring[i]! * side;
      const ay = ring[i + 1]! * side;
      const bx = ring[(i + 2) % ring.length]! * side;
      const by = ring[(i + 3) % ring.length]! * side;
      const length = Math.hypot(bx - ax, by - ay);
      if (length < 1e-6) continue;
      const nx = ((by - ay) / length) * gap;
      const ny = ((ax - bx) / length) * gap;
      for (let along = 0.5; along < length; along += 1) {
        const x = ax + ((bx - ax) * along) / length;
        const y = ay + ((by - ay) * along) / length;
        count += 1;
        const one = at(x + nx, y + ny);
        const other = at(x - nx, y - ny);
        if (one < 0 || other < 0) continue;
        const [inner, outer] =
          cover[one]! > cover[other]! ? [one, other] : [other, one];
        const scale = skip.side / side;
        const cell =
          Math.floor(Math.floor(outer / side) * scale) * skip.side +
          Math.floor((outer % side) * scale);
        if (!skip.mask[cell]) pairs.push({ inner, outer });
      }
    }
  }
  if (pairs.length < 8) return 0;
  const toneAt = (i: number) =>
    0.3 * pixels[i * 4]! +
    0.59 * pixels[i * 4 + 1]! +
    0.11 * pixels[i * 4 + 2]!;
  const tones = pairs.map(({ outer }) => toneAt(outer)).sort((a, b) => a - b);
  const skin = tones[tones.length >> 1]!;
  const left = pairs.filter(
    ({ inner, outer }) =>
      toneAt(outer) > skin + 45 && toneAt(outer) > toneAt(inner) + 30,
  );
  return left.length / count;
}
