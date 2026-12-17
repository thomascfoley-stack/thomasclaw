import type { Outline } from "~/lib/live-avatar/outline";
import { fitRig, type AvatarRig, type Oval } from "~/lib/live-avatar/rig";
import type { Frame } from "./avatar-frame";
import {
  inCrop,
  onPhoto,
  type Crop,
  type Mask,
  type Point,
} from "./known-face-nets";

// Turns the points of a face into the rig that the avatar engine animates.
// The numbers are the ones MediaPipe gives its 478 points; left and right are
// as seen in the picture, along each lid or lip from its left end.
const EYES = [
  {
    outer: 33,
    inner: 133,
    upper: [33, 246, 161, 160, 159, 158, 157, 173, 133],
    lower: [133, 155, 154, 153, 145, 144, 163, 7],
  },
  {
    outer: 263,
    inner: 362,
    upper: [362, 398, 384, 385, 386, 387, 388, 466, 263],
    lower: [263, 249, 390, 373, 374, 380, 381, 382],
  },
];
const LIPS = {
  upper: [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291],
  lower: [291, 375, 321, 405, 314, 17, 84, 181, 91, 146],
};
// The tip of the nose, its wings and what is under it.
const NOSE = [1, 4, 5, 64, 294, 2, 48, 278];
// Around the face from the middle of the forehead, rightwards.
const FACE = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378,
  400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21,
  54, 103, 67, 109,
];
const FOREHEAD = 10;
const CHIN = 152;

// How much of a head is above the middle of the forehead point, in heights of
// the face below it, when no hair shows how high it goes.
const CROWN = 0.27;

const mean = (points: Point[]): Point => ({
  x: points.reduce((sum, { x }) => sum + x, 0) / points.length,
  y: points.reduce((sum, { y }) => sum + y, 0) / points.length,
});

// A closed curve through the points, `steps` places between each two.
function smoothRing(points: Point[], steps: number): Point[] {
  const at = (i: number) => points[(i + points.length) % points.length]!;
  return points.flatMap((from, i) => {
    const [before, to, after] = [at(i - 1), at(i + 1), at(i + 2)];
    return Array.from({ length: steps }, (_, step) => {
      const t = step / steps;
      const curve = (a: number, b: number, c: number, d: number) =>
        b +
        0.5 *
          t *
          (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
      return {
        x: curve(before.x, from.x, to.x, after.x),
        y: curve(before.y, from.y, to.y, after.y),
      };
    });
  });
}

// The way the head is tilted and how large its face is.
export function axesOf(points: Point[]) {
  const [left, right] = EYES.map(({ upper, lower }) =>
    mean([...upper, ...lower].map((i) => points[i]!)),
  );
  const top = points[FOREHEAD]!;
  const chin = points[CHIN]!;
  const angle = Math.atan2(right!.y - left!.y, right!.x - left!.x);
  return {
    angle,
    tall: Math.hypot(top.x - chin.x, top.y - chin.y),
    // Away from the chin.
    up: {
      x: (top.x - chin.x) / Math.hypot(top.x - chin.x, top.y - chin.y),
      y: (top.y - chin.y) / Math.hypot(top.x - chin.x, top.y - chin.y),
    },
    middle: mean(FACE.map((i) => points[i]!)),
  };
}

// The square the edge of the head is looked for in: the head with room around it, upright.
export function headCrop(points: Point[]): Crop {
  const { angle, tall, up, middle } = axesOf(points);
  return {
    cx: middle.x + up.x * tall * 0.25,
    cy: middle.y + up.y * tall * 0.25,
    side: tall * 2.6,
    angle,
  };
}

// The network draws an eye a little smaller than the opening between the lids
// is, above all at its outer corner. By how much was measured against eyes
// marked by hand; in widths of the eye.
const LID = 0.03;
const CORNER = 0.06;

function openingOf(points: Point[], eye: (typeof EYES)[number]): Point[] {
  const inner = points[eye.inner]!;
  const outer = points[eye.outer]!;
  const wide = Math.hypot(outer.x - inner.x, outer.y - inner.y) || 1;
  const along = {
    x: (outer.x - inner.x) / wide,
    y: (outer.y - inner.y) / wide,
  };
  const move = (lid: number[], sign: number) =>
    lid.map((i) => {
      const { x, y } = points[i]!;
      const out = ((x - inner.x) * along.x + (y - inner.y) * along.y) / wide;
      const part = Math.min(1, Math.max(0, out));
      const lift = sign * LID * wide * Math.sin(Math.PI * part) ** 0.7;
      const stretch = CORNER * wide * out;
      // Up is a quarter turn from the way to the right along the eye.
      const right = along.x >= 0 ? along : { x: -along.x, y: -along.y };
      return {
        x: x + along.x * stretch + right.y * lift,
        y: y + along.y * stretch - right.x * lift,
      };
    });
  return [...move(eye.upper, 1), ...move(eye.lower.slice(1), -1)];
}

export interface FaceShapes {
  eyes: Point[][];
  lips: Point[];
  nose: { x: number; y: number; rx: number; ry: number };
  head: Point[];
}

// The eyes to be seen: on a head seen from the side just the near one.
function eyesOf(points: Point[]) {
  const upright: Crop = { cx: 0, cy: 0, side: 1, angle: axesOf(points).angle };
  const [left, tip, right] = [234, 1, 454].map(
    (i) => inCrop(upright, points[i]!).x,
  );
  const at = (tip! - left!) / (right! - left!);
  return EYES.filter((_, i) => (i === 0 ? at > -HIDDEN : at < 1 + HIDDEN));
}

// How far past the edge of the face, in its widths, the tip of the nose is
// when the eye on that side can't be seen any more.
const HIDDEN = 0.2;

// The parts of a face, in the photo's pixels, from its points and from which
// pixels around it are a person.
export function shapesOf(points: Point[], person: Mask): FaceShapes {
  const pick = (list: number[]) => list.map((i) => points[i]!);
  return {
    eyes: eyesOf(points).map((eye) => smoothRing(openingOf(points, eye), 3)),
    lips: smoothRing(pick([...LIPS.upper, ...LIPS.lower.slice(1)]), 3),
    nose: noseOf(points),
    head: headOf(points, person),
  };
}

// A nose has no edge of its own on a photo, so it gets an oval, which moves
// with the skin around it: the wings and as much of the bridge again.
function noseOf(points: Point[]): FaceShapes["nose"] {
  const { angle } = axesOf(points);
  const upright: Crop = { cx: 0, cy: 0, side: 1, angle };
  const all = NOSE.map((i) => inCrop(upright, points[i]!));
  const x0 = Math.min(...all.map(({ x }) => x));
  const x1 = Math.max(...all.map(({ x }) => x));
  const y0 = Math.min(...all.map(({ y }) => y)) - 0.1 * (x1 - x0);
  const y1 = Math.max(...all.map(({ y }) => y));
  const middle = onPhoto(upright, (x0 + x1) / 2, (y0 + y1) / 2);
  return { ...middle, rx: (x1 - x0) / 2, ry: (y1 - y0) / 2 };
}

const at = ({ side, cover }: Mask, { x, y }: Point) => {
  const col = Math.floor(x * side);
  const row = Math.floor(y * side);
  return col < 0 || row < 0 || col >= side || row >= side
    ? 0
    : cover[row * side + col]!;
};

// Places around the head that its edge is looked for at.
const RAYS = 72;

// The head: the face, and above the ears as far as the hair or the hat goes.
function headOf(points: Point[], person: Mask): Point[] {
  const crop = headCrop(points);
  const { tall } = axesOf(points);
  const unit = tall / crop.side;
  const face = FACE.map((i) => inCrop(crop, points[i]!));
  const ears = mean([points[234]!, points[454]!].map((p) => inCrop(crop, p)));
  const seenFrom = ({ x, y }: Point) => ({
    turn: Math.atan2(y - ears.y, x - ears.x),
    far: Math.hypot(x - ears.x, y - ears.y),
  });
  const jaw = face.map(seenFrom);
  // How far the face reaches in a direction.
  const faceAt = (turn: number) => {
    let [before, after] = [jaw[0]!, jaw[0]!];
    let [least, most] = [Infinity, Infinity];
    for (const one of jaw) {
      const off = Math.atan2(
        Math.sin(one.turn - turn),
        Math.cos(one.turn - turn),
      );
      if (off <= 0 && -off < least) [least, before] = [-off, one];
      if (off > 0 && off < most) [most, after] = [off, one];
    }
    const part = least + most > 0 ? least / (least + most) : 0;
    return before.far + (after.far - before.far) * part;
  };
  // On a head turned to the side the nose and the lips are past the face.
  const front = [...NOSE, ...LIPS.upper, ...LIPS.lower]
    .map((i) => seenFrom(inCrop(crop, points[i]!)))
    .filter(({ turn, far }) => far > faceAt(turn));
  jaw.push(...front);
  const rays = Array.from({ length: RAYS }, (_, i) => {
    const turn = (i / RAYS) * Math.PI * 2;
    const [dx, dy] = [Math.cos(turn), Math.sin(turn)];
    const start = faceAt(turn);
    // Straight up 1, sideways 0, below that less than 0.
    const up = -dy;
    const usual = start + Math.max(0, up) ** 0.7 * CROWN * unit;
    // Below the ears there is hair and a neck, but no more head.
    if (up < -0.35) return { turn, far: start };
    const most = start + (0.55 + 0.25 * Math.max(0, up)) * unit;
    const step = 0.004;
    let far = start;
    let gap = 0;
    for (let out = start * 0.9; out < most; out += step) {
      const place = { x: ears.x + dx * out, y: ears.y + dy * out };
      if (at(person, place) > 0.5) {
        far = Math.max(far, out);
        gap = 0;
      } else {
        gap += step;
        if (gap > 0.05 * unit) break;
      }
    }
    // Running on to the end means that the edge wasn't seen, and so does
    // nothing at all above the forehead: even a bald head goes on there.
    const known =
      far < most - 2 * step && (up < 0.7 || far > start + 0.08 * unit);
    // Towards the ears the face counts more and more: beside them is a hand
    // or a ponytail as often as hair.
    const part = Math.min(1, Math.max(0, (up + 0.35) / 0.55));
    return { turn, far: start + ((known ? far : usual) - start) * part };
  });
  // The middle one of several neighbours, and then nothing that sticks out.
  const middleOf = (list: typeof rays, i: number, reach: number) =>
    Array.from(
      { length: 2 * reach + 1 },
      (_, k) => list[(i + k - reach + RAYS) % RAYS]!.far,
    ).sort((a, b) => a - b)[reach]!;
  const calm = rays
    .map((ray, i) => ({ ...ray, far: middleOf(rays, i, 3) }))
    .map((ray, i, all) => ({
      ...ray,
      far: Math.min(ray.far, middleOf(all, i, 8) * 1.12),
    }))
    .map((ray, i, all) => {
      const near = (by: number) => all[(i + by + RAYS) % RAYS]!.far;
      return {
        ...ray,
        far: (near(-2) + near(2) + 2 * (near(-1) + near(1)) + 3 * ray.far) / 9,
      };
    });
  return calm.map(({ turn, far }) =>
    onPhoto(crop, ears.x + Math.cos(turn) * far, ears.y + Math.sin(turn) * far),
  );
}

// The shapes as a rig on a square of the photo.
export function rigOf(shapes: FaceShapes, { x, y, side }: Frame): AvatarRig {
  const ring = (points: Point[]): Outline => [
    points.flatMap((point) => [(point.x - x) / side, (point.y - y) / side]),
  ];
  const drawn = (points: Point[]): Oval => ({
    cx: 0.5,
    cy: 0.5,
    rx: 0.1,
    ry: 0.1,
    outline: ring(points),
  });
  return fitRig({
    head: drawn(shapes.head),
    eyes: shapes.eyes.map(drawn),
    mouth: drawn(shapes.lips),
    nose: {
      cx: (shapes.nose.x - x) / side,
      cy: (shapes.nose.y - y) / side,
      rx: shapes.nose.rx / side,
      ry: shapes.nose.ry / side,
    },
    sways: [],
    energy: 1,
  });
}
