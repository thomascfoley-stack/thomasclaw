import type { Frame } from "./avatar-frame";
import type { Photo } from "./avatar-upload";
import {
  boxAround,
  long,
  middle,
  tall,
  toSheet,
  wide,
  type Box,
  type Point,
} from "./recognise-shapes";
import { pixelsOf } from "./recognise-sheets";

// What is odd about a face as it was marked, told without asking anyone: by
// where its parts lie, and by whether their lines follow anything in the
// picture.

export const PARTS = ["eye0", "eye1", "mouth", "nose"] as const;
export type PartName = (typeof PARTS)[number];

export interface Marks {
  // All in the photo's pixels.
  head: Box;
  eyes: Point[][];
  mouth: Point[] | null;
  nose: Point[] | null;
}

export const ringOf = (marks: Marks, part: PartName) =>
  part === "eye0"
    ? marks.eyes[0]
    : part === "eye1"
      ? marks.eyes[1]
      : marks[part];

export function doubtsAbout(photo: Photo, marks: Marks): PartName[] {
  const odd = new Set(misplaced(marks));
  return PARTS.filter((part) => {
    const ring = ringOf(marks, part);
    return odd.has(part) || (ring && onEdge(photo, ring) < leastOnEdge(part));
  });
}

function misplaced({ head, eyes, mouth, nose }: Marks): PartName[] {
  const odd: PartName[] = [];
  const inHead = ([x, y]: Point) =>
    x > head[0] && x < head[2] && y > head[1] && y < head[3];
  const boxes = eyes.map(boxAround);
  boxes.forEach((box, i) => {
    const share = long(box) / long(head);
    if (!inHead(middle(box)) || share < 0.03 || share > 0.6) {
      odd.push(i === 0 ? "eye0" : "eye1");
    }
  });
  const lips = mouth && middle(boxAround(mouth));
  const tip = nose && middle(boxAround(nose));
  if (lips && !inHead(lips)) odd.push("mouth");
  if (tip && !inHead(tip)) odd.push("nose");

  const [a, b] = boxes;
  if (!a || !b) return odd;
  const [ax, ay] = middle(a);
  const [bx, by] = middle(b);
  const far = Math.max(1, Math.hypot(bx - ax, by - ay));
  const ratio = Math.sqrt((wide(a) * tall(a)) / (wide(b) * tall(b)));
  if (ratio > 2.2) odd.push("eye1");
  if (ratio < 1 / 2.2) odd.push("eye0");
  // Both marks on one eye.
  if (far < 0.45 * (wide(a) + wide(b))) odd.push("eye1");

  // Where nose and mouth are from the middle between the eyes: how far down,
  // at a right angle to the line through them, and how far to the side.
  const [cos, sin] = [(bx - ax) / far, (by - ay) / far];
  const from = ([x, y]: Point) => {
    const [u, v] = [x - (ax + bx) / 2, y - (ay + by) / 2];
    return {
      down: (v * cos - u * sin) / far,
      aside: (u * cos + v * sin) / far,
    };
  };
  const low = [lips, tip].filter((spot) => spot !== null).map(from);
  // Down is where they are, also on a face that is upside down.
  const way = low.reduce((sum, { down }) => sum + down, 0) < 0 ? -1 : 1;
  const off = (spot: Point, least: number) => {
    const { down, aside } = from(spot);
    return way * down < least || Math.abs(aside) > 1;
  };
  if (lips && off(lips, 0.25)) odd.push("mouth");
  if (tip && off(tip, -0.05)) odd.push("nose");
  if (lips && tip && way * (from(tip).down - from(lips).down) > 0.05) {
    odd.push("nose");
  }
  return odd;
}

// Right marks lie on an edge for at least this much of their length 19 times
// out of 20; three in four of those beside the part don't.
const leastOnEdge = (part: PartName) =>
  part === "mouth" ? 0.62 : part === "nose" ? 0.5 : 0.6;

// A piece of the photo is measured at this many pixels.
const PIECE = 160;
// A step this large in red, green and blue together counts in full.
const FULL_STEP = 40;

// The share of a closed line that runs along a step in tone or colour, 0 to 1.
// Nearly every right mark does.
function onEdge(photo: Photo, line: Point[]): number {
  const around = boxAround(line);
  const side = 1.6 * long(around);
  const [cx, cy] = middle(around);
  const frame: Frame = { x: cx - side / 2, y: cy - side / 2, side };
  const { data } = pixelsOf(photo, frame, PIECE);
  const ring = line.map(toSheet(frame, PIECE));
  const box = boxAround(ring);
  const reach = Math.max(1.5, 0.08 * Math.sqrt(wide(box) * tall(box)));
  const cell = (v: number) => Math.min(PIECE - 1, Math.max(0, Math.round(v)));
  const at = (x: number, y: number) => 4 * (cell(y) * PIECE + cell(x));
  let on = 0;
  let all = 0;
  ring.forEach(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length]!;
    const length = Math.hypot(bx - ax, by - ay);
    if (length === 0) return;
    const nx = ((by - ay) / length) * reach;
    const ny = (-(bx - ax) / length) * reach;
    const [x, y] = [(ax + bx) / 2, (ay + by) / 2];
    const a = at(x + nx, y + ny);
    const b = at(x - nx, y - ny);
    const step = Math.hypot(
      data[a]! - data[b]!,
      data[a + 1]! - data[b + 1]!,
      data[a + 2]! - data[b + 2]!,
    );
    all += length;
    on += length * Math.min(1, step / FULL_STEP);
  });
  return all === 0 ? 0 : on / all;
}
