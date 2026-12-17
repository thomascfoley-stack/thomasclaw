import type { Frame } from "./avatar-frame";

// left, top, right, bottom
export type Box = [number, number, number, number];
export type Point = [number, number];

export const wide = (box: Box) => box[2] - box[0];
export const tall = (box: Box) => box[3] - box[1];
export const long = (box: Box) => Math.max(wide(box), tall(box));
export const middle = (box: Box): Point => [
  (box[0] + box[2]) / 2,
  (box[1] + box[3]) / 2,
];

export const union = (boxes: Box[]): Box => [
  Math.min(...boxes.map((box) => box[0])),
  Math.min(...boxes.map((box) => box[1])),
  Math.max(...boxes.map((box) => box[2])),
  Math.max(...boxes.map((box) => box[3])),
];

export const boxAround = (points: Point[]): Box => [
  Math.min(...points.map(([x]) => x)),
  Math.min(...points.map(([, y]) => y)),
  Math.max(...points.map(([x]) => x)),
  Math.max(...points.map(([, y]) => y)),
];

export function ovalIn(box: Box, count: number): Point[] {
  const [x, y] = middle(box);
  return Array.from({ length: count }, (_, i) => {
    const turn = (2 * Math.PI * i) / count;
    return [
      x + (wide(box) / 2) * Math.cos(turn),
      y + (tall(box) / 2) * Math.sin(turn),
    ];
  });
}

// How much of what two boxes cover they have in common: 1 for the same box, 0
// for two that don't touch.
export function shared(a: Box, b: Box) {
  const across = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const down = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  const both = Math.max(0, across) * Math.max(0, down);
  const all = wide(a) * tall(a) + wide(b) * tall(b) - both;
  return both / Math.max(1e-6, all);
}

// Every picture a model is shown is a square of this many pixels. At exactly
// 1000, the pixels some models count in, the 0 to 1000 scale others are
// trained on and the numbers on the grid are all the same, and no provider
// scales it down first.
export const SHEET = 1000;

// From the pixels of a sheet to the photo's, and back.
export const fromSheet =
  ({ x, y, side }: Frame) =>
  ([u, v]: Point): Point => [x + (u * side) / SHEET, y + (v * side) / SHEET];
export const toSheet =
  ({ x, y, side }: Frame, sheet = SHEET) =>
  ([u, v]: Point): Point => [
    ((u - x) * sheet) / side,
    ((v - y) * sheet) / side,
  ];
export const moveBox = (box: Box, move: (point: Point) => Point): Box => [
  ...move([box[0], box[1]]),
  ...move([box[2], box[3]]),
];

// The most points an outline may have in a rig (MAX_RING in rig.ts).
const MOST_POINTS = 200;

// A closed curve through points that were placed by eye: rounder between them
// than straight lines, and still through every one.
export function curveThrough(points: Point[]): Point[] {
  const count = points.length;
  const steps = Math.max(1, Math.min(6, Math.floor(MOST_POINTS / count)));
  return points.flatMap((b, i) => {
    const a = points[(i + count - 1) % count]!;
    const c = points[(i + 1) % count]!;
    const d = points[(i + 2) % count]!;
    return Array.from({ length: steps }, (_, k): Point => {
      const t = k / steps;
      const at = (j: 0 | 1) =>
        0.5 *
        (2 * b[j] +
          (c[j] - a[j]) * t +
          (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t +
          (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3);
      return [at(0), at(1)];
    });
  });
}
