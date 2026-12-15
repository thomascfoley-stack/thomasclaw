import type { Outline } from "./outline";
import type { AvatarPose } from "./pose";
import { distanceTo, fillGaps, fillOutline, soften } from "./raster";
import type { Oval, Sway } from "./rig";

// A part with an exact outline, cut out of the picture so it can move on its
// own: its colours (RGBA, multiplied by how much of the pixel it covers) and,
// per pixel, how far away to read them from when it moves by 1 (dx, dy) and
// how that grows with the square of the move, which keeps a turn round.
export interface Layer {
  x0: number;
  y0: number;
  w: number;
  h: number;
  colour: Float32Array;
  dx: Float32Array;
  dy: Float32Array;
  ex: Float32Array;
  ey: Float32Array;
  // Where all of it goes in one piece when the face slides by so much; null to
  // turn as the picture around it does.
  turn: ((slideX: number, slideY: number) => { x: number; y: number }) | null;
  amount: (pose: AvatarPose) => number;
}

// A part to cut out, measured in pixels of the picture.
export type Cut = { outline: Outline } & (
  | { kind: "nose"; at: Oval }
  | { kind: "sway"; at: Sway; index: number }
);

// How much of its own half width a nose wiggles, and how much of that its
// edge takes part in: its middle moves most, like something soft.
const NOSE_REACH = 0.22;
const NOSE_EDGE = 0.4;

// How far a hand waves each way, in radians.
const WAVE = 0.36;

// The most a nose wiggles, as a fraction of the picture, however large.
const NOSE_MOST = 0.025;
// How much further than the face it sits on a nose swings round, for being
// nearer.
const NOSE_NEARER = 1.3;

// How far each side of a part's outline its colour mixes with what is next to
// it, in pixels. All of that is painted over where the part was, or it would
// stay behind as a ghost.
export const rimOf = (size: number) => Math.max(2, size * 0.007);

// How unlike two colours have to be (squared, over RGBA) before they say more
// about which of them a pixel on the edge is than the outline does.
const TELLING = 1200;

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

interface Motion {
  // The furthest anything in it gets from where it is at rest.
  reach: number;
  // How much of its move it can make each way without leaving the picture.
  back?: number;
  on?: number;
  at: (
    x: number,
    y: number,
  ) => { dx: number; dy: number; ex?: number; ey?: number };
}

// A hand turns about the point its arm hangs from. The arm bends over its
// first stretch, so it doesn't tear away from the shoulder or the sleeve.
function waveOf(at: Sway, region: Uint8Array, size: number): Motion {
  const { ax, ay } = at;
  const away: number[] = [];
  region.forEach((on, i) => {
    if (!on) return;
    const x = i % size;
    away.push(Math.hypot(x - ax, (i - x) / size - ay));
  });
  const span = Math.max(
    1,
    away.reduce((most, far) => Math.max(most, far), 0),
  );
  const start = 0.25 * span;
  const thick = away.filter((far) => far < start).length / start / 2;
  const joint = Math.min(0.3 * span, thick);
  // A hand near the edge of the picture waves further the other way.
  const room = (way: 1 | -1) => {
    for (let part = 1; part > 0.25; part -= 0.125) {
      const cos = Math.cos(WAVE * part);
      const sin = Math.sin(WAVE * part) * way;
      let lost = 0;
      region.forEach((on, i) => {
        if (!on) return;
        const x = (i % size) - ax;
        const y = Math.floor(i / size) - ay;
        const nx = ax + x * cos - y * sin;
        const ny = ay + x * sin + y * cos;
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) lost += 1;
      });
      if (lost < away.length * 0.004) return part;
    }
    return 0.25;
  };
  return {
    reach: 1.1 * WAVE * span,
    on: room(1),
    back: room(-1),
    at: (x, y) => {
      const rx = x - ax;
      const ry = y - ay;
      const t = clamp((Math.hypot(rx, ry) - joint) / (0.4 * span), 0, 1);
      const turn = WAVE * t * t * (3 - 2 * t);
      const round = (turn * turn) / 2;
      return {
        dx: turn * ry,
        dy: -turn * rx,
        ex: -round * rx,
        ey: -round * ry,
      };
    },
  };
}

// How far each pixel of a cut-out moves. A nose wiggles sideways, a hand
// waves, and anything else swings across the point it hangs from, which
// stays still.
function motionOf(cut: Cut, region: Uint8Array, size: number): Motion {
  if (cut.kind === "sway" && cut.at.hand) return waveOf(cut.at, region, size);
  if (cut.kind === "nose") {
    const inside = distanceTo((i) => !region[i], size, size);
    let deepest = 1;
    for (const far of inside) if (far < 1e5 && far > deepest) deepest = far;
    const depth = soften(inside, size, size, deepest * 0.3);
    const reach = Math.min(
      NOSE_MOST * size,
      NOSE_REACH * Math.min(cut.at.rx, cut.at.ry * 1.5),
    );
    return {
      reach,
      at: (x, y) => {
        const deep = clamp(depth[y * size + x]! / deepest, 0, 1);
        return { dx: -reach * (NOSE_EDGE + (1 - NOSE_EDGE) * deep), dy: 0 };
      },
    };
  }
  const { cx, cy, ax, ay } = cut.at;
  const offset = Math.hypot(cx - ax, cy - ay);
  const alongX = offset < 0.5 ? 0 : (cx - ax) / offset;
  const alongY = offset < 0.5 ? -1 : (cy - ay) / offset;
  let span = 1;
  for (let i = 0; i < region.length; i += 1) {
    if (!region[i]) continue;
    const x = i % size;
    const y = (i - x) / size;
    span = Math.max(span, (x - ax) * alongX + (y - ay) * alongY);
  }
  return {
    reach: 0.12 * span,
    at: (x, y) => {
      const out = clamp(((x - ax) * alongX + (y - ay) * alongY) / span, 0, 1);
      const swing = out ** 1.3 * 0.12 * span;
      return { dx: alongY * swing, dy: -alongX * swing };
    },
  };
}

function copyBox(
  from: Float32Array,
  size: number,
  box: { x0: number; y0: number; w: number; h: number },
) {
  const to = new Float32Array(box.w * box.h * 4);
  for (let row = 0; row < box.h; row += 1) {
    const start = ((box.y0 + row) * size + box.x0) * 4;
    to.set(from.subarray(start, start + box.w * 4), row * box.w * 4);
  }
  return to;
}

// A layer whose edge is still to be worked out. Until then `colour` is the
// part's own colour everywhere.
interface Lifted {
  layer: Layer;
  // What its box of the picture looked like with it in place.
  before: Float32Array;
  // How much of each pixel its outline covers.
  edge: number[];
  // The pixels along that edge, which may be part it and part what is behind.
  open: Uint8Array;
}

// Works out how much of each pixel along a layer's edge is the layer, and
// gives the rest of its colour back to `base`, so that the two together are
// the picture as it was and neither takes any of the other along. `all` is
// everything behind the layer and `taken` how much of that is other layers;
// the layer is then laid over them.
function settle(
  { layer, before, edge, open }: Lifted,
  base: Float32Array,
  all: Float32Array,
  taken: Float32Array,
  size: number,
) {
  const { colour, x0, y0, w } = layer;
  edge.forEach((covered, cell) => {
    const at = cell * 4;
    const col = cell % w;
    const pixel = (y0 + (cell - col) / w) * size + x0 + col;
    const i = pixel * 4;
    let part = covered;
    if (open[cell]) {
      // Where between the two colours this pixel lies.
      let shared = TELLING * covered;
      let whole = TELLING;
      for (let k = 0; k < 4; k += 1) {
        const gap = colour[at + k]! - all[i + k]!;
        shared += gap * (before[at + k]! - all[i + k]!);
        whole += gap * gap;
      }
      part = clamp(shared / whole, 0, 1);
      // Over nothing at all, how see-through it is says it better: a line
      // drawn around the part is part of it, whatever its colour.
      const solid = colour[at + 3]! - all[i + 3]!;
      if (solid > 200)
        part = clamp((before[at + 3]! - all[i + 3]!) / solid, 0, 1);
      if (part < 0.02) part = 0;
      // What shows through is known better from the pixel itself than from
      // what was painted in, unless hardly any does.
      const show = taken[pixel]! < 0.02 ? clamp((0.9 - part) / 0.3, 0, 1) : 0;
      for (let k = 3; k >= 0 && show > 0; k -= 1) {
        const back = clamp(
          (before[at + k]! - part * colour[at + k]!) / (1 - part),
          0,
          k === 3 ? 255 : all[i + 3]!,
        );
        all[i + k]! += show * (back - all[i + k]!);
        base[i + k] = all[i + k]!;
      }
    }
    for (let k = 3; k >= 0; k -= 1) {
      const own =
        open[cell] && part > 0
          ? before[at + k]! - (1 - part) * all[i + k]!
          : colour[at + k]! * part;
      colour[at + k] = clamp(own, 0, k === 3 ? 255 : colour[at + 3]!);
    }
    const through = 1 - colour[at + 3]! / 255;
    for (let k = 0; k < 4; k += 1)
      all[i + k] = colour[at + k]! + through * all[i + k]!;
    taken[pixel] = 1 - through * (1 - taken[pixel]!);
  });
}

// Takes the parts out of the picture one at a time, the front one first, and
// paints in what each was hiding: the part behind it where that one carries
// on, the picture where nothing does. So a nose in front of an ear can be
// moved without taking any of the ear along, and the ear has no nose-shaped
// hole in it.
//
// `cuts` run from the back to the front; the layers come back front first.
// `dome` is how much of the head's turn each pixel takes. `touchUp` may change
// the picture left behind before the parts are fitted over it, so that all of
// it together is the picture it came from.
export function cutLayers(
  source: Float32Array,
  size: number,
  cuts: Cut[],
  dome: Float32Array,
  touchUp: (base: Float32Array) => void = () => undefined,
): { base: Float32Array; layers: Layer[] } {
  const picture = source.slice();
  const count = size * size;
  // Which part each pixel belongs to: 0 for the picture, else its place in
  // `cuts` plus 1. Where outlines overlap, the one in front has it.
  const owner = new Uint8Array(count);
  const covers = cuts.map(({ outline }, index) => {
    const cover = fillOutline(outline, size);
    for (let i = 0; i < count; i += 1)
      if (cover[i]! >= 0.5) owner[i] = index + 1;
    return cover;
  });
  // Pixels a part was given because the one in front of it hid them.
  const given = new Uint8Array(count);
  const rim = rimOf(size);
  const layers: Layer[] = [];
  // For each layer, what its colours are worked out from once everything
  // behind it is known.
  const lifted: Lifted[] = [];

  for (let id = cuts.length; id > 0; id -= 1) {
    const cut = cuts[id - 1]!;
    const region = new Uint8Array(count);
    let left = size;
    let top = size;
    let right = -1;
    let bottom = -1;
    for (let i = 0; i < count; i += 1) {
      if (owner[i] !== id) continue;
      region[i] = 1;
      const x = i % size;
      const y = (i - x) / size;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    if (right < 0) continue;

    const motion = motionOf(cut, region, size);
    // A nose keeps its shape when the head turns, where the face around it
    // is stretched. Hands stay with the body.
    let turn: Layer["turn"] = null;
    if (cut.kind === "nose") {
      let held = 0;
      let cells = 0;
      region.forEach((on, i) => {
        if (!on) return;
        held += dome[i]!;
        cells += 1;
      });
      const grip = Math.max(0.4, (NOSE_NEARER * held) / cells);
      const hold = (slide: number, back: number, on: number) => {
        // It slows down before it would leave the picture.
        const room = Math.max(0.5, slide > 0 ? on : back);
        return room * Math.tanh((slide * grip) / room);
      };
      const ends = { right: size - 1 - right, bottom: size - 1 - bottom };
      turn = (slideX, slideY) => ({
        x: hold(slideX, left, ends.right),
        y: hold(slideY, top, ends.bottom),
      });
      motion.on = clamp(ends.right / motion.reach, 0.2, 1);
      motion.back = clamp(left / motion.reach, 0.2, 1);
    } else if (cut.at.hand) turn = () => ({ x: 0, y: 0 });
    const reach = Math.ceil(motion.reach + rim) + 3;
    const x0 = Math.max(0, left - reach);
    const y0 = Math.max(0, top - reach);
    const box = {
      x0,
      y0,
      w: Math.min(size - 1, right + reach) - x0 + 1,
      h: Math.min(size - 1, bottom + reach) - y0 + 1,
    };
    const cells = box.w * box.h;
    const inBox = <T>(read: (i: number) => T) =>
      Array.from({ length: cells }, (_, cell) => {
        const col = cell % box.w;
        return read((box.y0 + (cell - col) / box.w) * size + box.x0 + col);
      });

    // The part's own colours, carried past its edge from well inside it, where
    // nothing of what is next to it is mixed in.
    const own = Uint8Array.from(inBox((i) => region[i]!));
    const before = copyBox(picture, size, box);
    const colour = before.slice();
    const deep = distanceTo((cell) => own[cell] === 0, box.w, box.h);
    const deepest = deep.reduce((most, far) => Math.max(most, far), 0);
    const inner = Math.min(rim, deepest * 0.4);
    const pure = Uint8Array.from(deep, (far) => (far > inner ? 1 : 0));
    fillGaps(colour, pure, box.w, box.h);
    // Its drawn edge is kept sharp; one that was hidden is only a guess.
    const soft = soften(Float32Array.from(own), box.w, box.h, 1);
    const near = distanceTo((cell) => own[cell] === 1, box.w, box.h);
    const places = inBox((i) => i);
    const edge = places.map((i, cell) => {
      if (given[i]) return soft[cell]!;
      const part = covers[id - 1]![i]!;
      return region[i] || part < 0.5 ? part : 0;
    });
    // Where the picture itself shows how much of a pixel is this part.
    const open = Uint8Array.from(places, (i, cell) =>
      !given[i] && deep[cell]! <= inner && near[cell]! <= rim ? 1 : 0,
    );
    const dx = new Float32Array(cells);
    const dy = new Float32Array(cells);
    const ex = new Float32Array(cells);
    const ey = new Float32Array(cells);
    for (let cell = 0; cell < cells; cell += 1) {
      const col = cell % box.w;
      const by = motion.at(box.x0 + col, box.y0 + (cell - col) / box.w);
      dx[cell] = by.dx;
      dy[cell] = by.dy;
      ex[cell] = by.ex ?? 0;
      ey[cell] = by.ey ?? 0;
    }
    const layer: Layer = {
      ...box,
      colour,
      dx,
      dy,
      ex,
      ey,
      turn,
      amount: (pose) => {
        const by = cut.kind === "nose" ? pose.nose : pose.sways[cut.index];
        return (by ?? 0) * (((by ?? 0) > 0 ? motion.on : motion.back) ?? 1);
      },
    };
    layers.push(layer);
    lifted.push({ layer, before, edge, open });

    // What it was hiding. Each hidden pixel joins whatever is nearest to it.
    const gone = Uint8Array.from(near, (far) => (far <= rim ? 1 : 0));
    const owners = Uint8Array.from(inBox((i) => owner[i]!));
    const behind = [...new Set(owners)].filter((other) => other !== id);
    const nearest = new Float32Array(cells).fill(Infinity);
    for (const other of behind) {
      const visible = Uint8Array.from(owners, (has, cell) =>
        has === other && !gone[cell] ? 1 : 0,
      );
      if (!visible.includes(1)) continue;
      const far = distanceTo((cell) => visible[cell] === 1, box.w, box.h);
      const filled = copyBox(picture, size, box);
      fillGaps(filled, visible, box.w, box.h);
      for (let cell = 0; cell < cells; cell += 1) {
        if (!gone[cell] || far[cell]! >= nearest[cell]!) continue;
        nearest[cell] = far[cell]!;
        const col = cell % box.w;
        const i = (box.y0 + (cell - col) / box.w) * size + box.x0 + col;
        owner[i] = other;
        given[i] = 1;
        for (let k = 0; k < 4; k += 1)
          picture[i * 4 + k] = filled[cell * 4 + k]!;
      }
    }
  }
  touchUp(picture);
  const all = picture.slice();
  const taken = new Float32Array(count);
  for (const part of lifted.reverse()) settle(part, picture, all, taken, size);
  return { base: picture, layers };
}
