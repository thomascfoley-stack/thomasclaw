import type { JSONValue } from "ai";
import {
  boxAround,
  long,
  middle,
  ovalIn,
  shared,
  SHEET,
  tall,
  union,
  wide,
  type Box,
  type Point,
} from "./recognise-shapes";

// Reads what a model answered, however it wrote it: in the form asked for, as
// text around some JSON, with other names for the same thing, in fractions or
// percent instead of pixels, or with y before x. Everything comes out in the
// pixels of the picture it was shown.

type Json = JSONValue | undefined;
type JsonObject = Record<string, JSONValue>;
const isObject = (value: Json): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// The first whole JSON value in a text.
function jsonIn(answer: Json): Json {
  if (typeof answer !== "string") return answer;
  const text = answer.replace(/<think>[\s\S]*?<\/think>/g, "");
  for (let from = text.search(/[[{]/); from >= 0; ) {
    let depth = 0;
    let quoted = false;
    for (let i = from; i < text.length; i += 1) {
      const c = text[i]!;
      if (quoted) {
        if (c === "\\") i += 1;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === "{" || c === "[") depth += 1;
      else if ((c === "}" || c === "]") && --depth === 0) {
        const value = parsed(text.slice(from, i + 1));
        if (value !== undefined) return value;
        break;
      }
    }
    if (depth > 0) {
      const value = parsed(closed(text.slice(from)));
      if (value !== undefined) return value;
    }
    const next = text.slice(from + 1).search(/[[{]/);
    from = next < 0 ? -1 : from + 1 + next;
  }
  return undefined;
}

// Each on top of the one before, only as far as needed.
const TIDY: ((text: string) => string)[] = [
  (text) => text,
  (text) =>
    text
      .replace(/\/\/[^\n"]*$/gm, "")
      .replace(/\bNone\b/g, "null")
      .replace(/\bTrue\b/g, "true")
      .replace(/\bFalse\b/g, "false")
      .replace(/,\s*([\]}])/g, "$1"),
  (text) =>
    text.replace(/'/g, '"').replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":'),
];

function parsed(text: string): Json {
  let tidied = text;
  for (const tidy of TIDY) {
    tidied = tidy(tidied);
    try {
      return JSON.parse(tidied) as JSONValue;
    } catch {
      // The next way of tidying, or none.
    }
  }
  return undefined;
}

// JSON that was cut off before its end: up to its last whole part, with what
// is still open closed.
function closed(text: string) {
  const open: string[] = [];
  let quoted = false;
  let end = 0;
  let left: string[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (quoted) {
      if (c === "\\") i += 1;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{") open.push("}");
    else if (c === "[") open.push("]");
    else if (c === "}" || c === "]") {
      open.pop();
      end = i + 1;
      left = [...open];
    }
  }
  return text.slice(0, end) + left.reverse().join("");
}

function numbersIn(value: Json): number[] {
  if (typeof value === "number") return [value];
  if (typeof value === "string") {
    return (value.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/gi) ?? []).map(Number);
  }
  if (Array.isArray(value)) return value.flatMap(numbersIn);
  return isObject(value) ? Object.values(value).flatMap(numbersIn) : [];
}

// What is under the first of these names that is there, however it is spelt.
function named(from: JsonObject, ...names: string[]): Json {
  const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const name of names) {
    for (const key of Object.keys(from)) {
      if (plain(key) === plain(name)) return from[key];
    }
  }
  return undefined;
}

function textOf(from: JsonObject, ...names: string[]) {
  const value = named(from, ...names);
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : null;
}

function numberOf(from: JsonObject, ...names: string[]) {
  const value = named(from, ...names);
  const number = typeof value === "string" ? parseFloat(value) : value;
  return typeof number === "number" && Number.isFinite(number) ? number : null;
}

const listed = (value: Json): JSONValue[] =>
  Array.isArray(value)
    ? value
    : isObject(value)
      ? Object.values(value)
      : value == null
        ? []
        : [value];

// A box as it was written: its corners, and whether x came first for sure.
interface Written {
  box: Box;
  sure: boolean;
}

const BOX_NAMES = ["box", "bbox", "bounding_box", "bounds", "bbox_2d", "rect"];

function writtenBox(value: Json): Written | null {
  if (!isObject(value)) {
    const list = numbersIn(value);
    if (list.length === 4) {
      const [a, b, c, d] = list as Box;
      // A second corner before the first one: it is the width and height.
      const size = c < a || d < b;
      return { box: size ? [a, b, a + c, b + d] : [a, b, c, d], sure: false };
    }
    return list.length >= 6 && list.length % 2 === 0
      ? { box: boxAround(pairsOf(list)), sure: false }
      : null;
  }
  const n = (...names: string[]) => numberOf(value, ...names);
  const left = n("left", "x1", "xmin", "x0", "x");
  const top = n("top", "y1", "ymin", "y0", "y");
  const right = n("right", "x2", "xmax");
  const bottom = n("bottom", "y2", "ymax");
  const corner = left !== null && top !== null;
  if (corner && right !== null && bottom !== null) {
    return { box: upright([left, top, right, bottom]), sure: true };
  }
  const across = n("width", "w");
  const down = n("height", "h");
  const cx = n("cx", "centerX", "centreX", "xc");
  const cy = n("cy", "centerY", "centreY", "yc");
  const rx = n("rx", "radiusX", "r", "radius") ?? (across && across / 2);
  const ry = n("ry", "radiusY", "r", "radius") ?? (down && down / 2);
  if (cx !== null && cy !== null && rx !== null && ry !== null) {
    return { box: [cx - rx, cy - ry, cx + rx, cy + ry], sure: true };
  }
  if (corner && across !== null && down !== null) {
    return { box: [left, top, left + across, top + down], sure: true };
  }
  // Gemini's own way has y first.
  const google = numbersIn(named(value, "box_2d"));
  if (google.length === 4) {
    const [y0, x0, y1, x1] = google as Box;
    return { box: upright([x0, y0, x1, y1]), sure: true };
  }
  for (const name of [...BOX_NAMES, "position", "points", "polygon"]) {
    const found = writtenBox(named(value, name));
    if (found) return found;
  }
  return null;
}

const upright = ([a, b, c, d]: Box): Box => [
  Math.min(a, c),
  Math.min(b, d),
  Math.max(a, c),
  Math.max(b, d),
];
const pairsOf = (list: number[]): Point[] =>
  Array.from({ length: list.length >> 1 }, (_, i) => [
    list[2 * i]!,
    list[2 * i + 1]!,
  ]);

// Pixels, the 0 to 1000 scale and the grid all agree on a picture this size.
// What is left are fractions and percent.
const scaleOf = (largest: number) =>
  largest <= 1.5 ? SHEET : largest <= 100 ? SHEET / 100 : 1;
const clamp = (value: number) => Math.min(SHEET, Math.max(0, value));

export interface SwingingPart {
  name: string;
  box: Box;
  // Where it is attached.
  joint: Point | null;
}
export interface Look {
  what: string;
  head: Box;
  eyes: Box[];
  mouth: Box | null;
  nose: Box | null;
  parts: SwingingPart[];
  hands: SwingingPart[];
}

// The first look. "none" when the model says there is no face, null when its
// answer can't be read.
export function readLook(answer: JSONValue): Look | "none" | null {
  let given = jsonIn(answer);
  // A list of labelled boxes instead of one object.
  if (Array.isArray(given)) given = fromLabels(given);
  if (!isObject(given)) return null;
  let top = given;
  for (const key of ["face", "result", "answer", "output", "data"]) {
    const inner = named(top, key);
    if (isObject(inner) && named(top, "head", "eyes") === undefined) {
      top = inner;
    }
  }
  if (named(top, "hasFace", "found") === false) return "none";

  const read = {
    head: writtenBox(named(top, "head", "faceBox", "headBox")),
    eyes: eyesIn(top)
      .map(writtenBox)
      .filter((box) => box !== null),
    mouth: writtenBox(named(top, "mouth", "lips")),
    nose: writtenBox(named(top, "nose")),
    parts: swingingIn(named(top, "parts", "sways", "swinging"), "Hair"),
    hands: swingingIn(named(top, "hands", "hand", "paws"), "Hand"),
  };
  const face = [read.head, ...read.eyes, read.mouth, read.nose].filter(
    (box) => box !== null,
  );
  const scale = scaleOf(
    Math.max(...face.flatMap(({ box }) => box.map(Math.abs))),
  );

  const what = (textOf(top, "what", "description") ?? "").slice(0, 120);
  // Plain lists of numbers may have y first.
  const make = (turn: boolean): Look | null => {
    const put = ({ box, sure }: Written) => {
      const [a, b, c, d] = box;
      return (turn && !sure ? [b, a, d, c] : box).map((v) =>
        clamp(v * scale),
      ) as Box;
    };
    const swing = (one: (typeof read.parts)[number]): SwingingPart => {
      const joint = one.joint?.map((v) => v * scale) as Point | undefined;
      const turned = turn && !one.sure && joint;
      return {
        name: one.name,
        box: put(one),
        joint: turned ? [joint[1], joint[0]] : (joint ?? null),
      };
    };
    return tidied({
      what,
      head: read.head && put(read.head),
      eyes: read.eyes.map(put),
      mouth: read.mouth && put(read.mouth),
      nose: read.nose && put(read.nose),
      parts: read.parts.map(swing),
      hands: read.hands.map(swing),
    });
  };
  const straight = make(false);
  if (!straight || face.every(({ sure }) => sure)) return straight;
  const other = make(true);
  return other && faceLike(other) > faceLike(straight) + 1.5 ? other : straight;
}

function eyesIn(top: JsonObject): JSONValue[] {
  const eyes = named(top, "eyes", "eye");
  if (eyes == null) {
    return [
      named(top, "leftEye", "eyeLeft", "eye1", "left"),
      named(top, "rightEye", "eyeRight", "eye2", "right"),
    ].filter((eye) => eye != null);
  }
  // Four numbers are one eye, not four.
  const one =
    Array.isArray(eyes) && eyes.every((value) => typeof value === "number");
  return one || (isObject(eyes) && writtenBox(eyes)) ? [eyes] : listed(eyes);
}

function swingingIn(value: Json, usual: string) {
  return listed(value).flatMap((one) => {
    // Its name, its box and its joint may all be in one list.
    const list = Array.isArray(one) ? one : [];
    const first = typeof list[0] === "string" ? list[0] : null;
    const box = writtenBox(first ? list.slice(1, 5) : one);
    if (!box) return [];
    const from = isObject(one) ? one : {};
    const spot = numbersIn(
      first ? list.slice(5) : named(from, "joint", "attached", "anchor"),
    );
    const x = numberOf(from, "jointX", "ax") ?? spot[0];
    const y = numberOf(from, "jointY", "ay") ?? spot[1];
    const name = first ?? textOf(from, "name", "label", "part") ?? usual;
    return [
      {
        ...box,
        name: name.slice(0, 24),
        joint: x === undefined || y === undefined ? null : ([x, y] as Point),
      },
    ];
  });
}

function fromLabels(list: JSONValue[]): JsonObject {
  const eyes: JSONValue[] = [];
  const parts: JSONValue[] = [];
  const hands: JSONValue[] = [];
  const out: JsonObject = { eyes, parts, hands };
  for (const one of list) {
    if (!isObject(one)) continue;
    const label = (textOf(one, "label", "name", "part") ?? "").toLowerCase();
    if (/eye(?!brow)/.test(label)) eyes.push(one);
    else if (/mouth|lips/.test(label)) out.mouth ??= one;
    else if (/nose|snout|beak/.test(label)) out.nose ??= one;
    else if (/hand|paw|wing/.test(label)) hands.push(one);
    else if (/head|face/.test(label)) out.head ??= one;
    else if (label && !label.includes("brow")) parts.push(one);
  }
  return out;
}

// How much a face laid out like this looks like one that is the right way up.
function faceLike({ head, eyes, mouth, nose }: Look) {
  const low = [mouth, nose].filter((box) => box !== null);
  let score = [...eyes, ...low].filter((box) => {
    const [x, y] = middle(box);
    return x > head[0] && x < head[2] && y > head[1] && y < head[3];
  }).length;
  if (eyes.length === 0) return score;
  // Two eyes lie side by side, mouth and nose under them.
  const [a, b] = eyes.map(middle);
  let far = wide(head) / 2;
  if (a && b) {
    far = Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1]));
    score += (Math.abs(a[0] - b[0]) - Math.abs(a[1] - b[1])) / far;
  }
  const [, level] = middle(union(eyes));
  for (const box of low) {
    const down = (2 * (middle(box)[1] - level)) / far;
    score += Math.max(-1, Math.min(1, down));
  }
  return score;
}

const real = (box: Box | null) =>
  box && wide(box) >= 2 && tall(box) >= 1 ? box : null;

// Two eyes at most, left one first, none twice; nothing empty; four parts and
// two hands. Null without a head or anything to tell from where it is.
function tidied(look: Omit<Look, "head"> & { head: Box | null }): Look | null {
  const mouth = real(look.mouth);
  const nose = real(look.nose);
  let eyes = look.eyes.filter(real);
  const given = look.head && long(look.head) >= 10 ? look.head : null;
  const head = given ?? (eyes.length ? headFrom(eyes, mouth ?? nose) : null);
  if (!head) return null;

  const beside = 0.15 * long(head);
  const near = (box: Box) => {
    const [x, y] = middle(box);
    return (
      x > head[0] - beside &&
      x < head[2] + beside &&
      y > head[1] - beside &&
      y < head[3] + beside
    );
  };
  if (eyes.some(near)) eyes = eyes.filter(near);
  eyes = eyes.filter(
    (box, i) => !eyes.slice(0, i).some((other) => shared(box, other) > 0.4),
  );
  if (eyes.length > 2) eyes = mostAlike(eyes);
  const largest = (parts: SwingingPart[], most: number) => {
    const size = ({ box }: SwingingPart) => wide(box) * tall(box);
    return parts
      .filter(({ box }) => real(box))
      .sort((a, b) => size(b) - size(a))
      .slice(0, most);
  };
  return {
    what: look.what,
    head,
    eyes: eyes.sort((a, b) => middle(a)[0] - middle(b)[0]),
    mouth,
    nose,
    parts: largest(look.parts, 4),
    hands: largest(look.hands, 2),
  };
}

// A head that wasn't given: from how far the eyes and the mouth are apart.
function headFrom(eyes: Box[], low: Box | null): Box {
  const all = union(low ? [...eyes, low] : eyes);
  const [x, y] = middle(all);
  const size = 1.1 * long(all);
  const box = [x - size, y - size * 1.15, x + size, y + size * 0.95];
  return box.map(clamp) as Box;
}

// Of more than two eyes, the two of the same size at the same height.
function mostAlike(eyes: Box[]): Box[] {
  let best = eyes.slice(0, 2);
  let least = Infinity;
  for (const a of eyes) {
    for (const b of eyes) {
      if (a === b) continue;
      const [ax, ay] = middle(a);
      const [bx, by] = middle(b);
      const sizes = (wide(a) * tall(a)) / (wide(b) * tall(b));
      const slope = Math.abs(ay - by) / Math.max(1, Math.abs(ax - bx));
      const odd = Math.abs(Math.log(sizes)) + 2 * slope;
      if (odd < least) [least, best] = [odd, [a, b]];
    }
  }
  return best;
}

// More points than this say nothing more about an edge.
const MOST_POINTS = 100;

// The points along an edge.
function readEdge(value: Json): Point[] | null {
  let from = value;
  if (isObject(from)) {
    if (named(from, "seen", "visible") === false) return null;
    from =
      named(from, "points", "polygon", "outline", "edge", "contour", "path") ??
      from;
  }
  let points: Point[];
  if (Array.isArray(from) && from.length > 0 && from.every(isObject)) {
    points = [];
    for (const point of from) {
      const [x, y] = [numberOf(point, "x"), numberOf(point, "y")];
      if (x === null || y === null) return null;
      points.push([x, y]);
    }
  } else {
    const list = isObject(from) ? [] : numbersIn(from);
    const box = list.length > 4 ? null : writtenBox(from);
    if (!box && list.length <= 4) return null;
    points = box ? ovalIn(box.box, 16) : pairsOf(list);
  }
  const every = Math.ceil(points.length / MOST_POINTS);
  points = points.filter((_, i) => i % every === 0);
  const scale = scaleOf(Math.max(...points.flat().map(Math.abs)));
  points = points.map(([x, y]) => [clamp(x * scale), clamp(y * scale)]);
  const same = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1;
  points = points.filter((p, i) => i === 0 || !same(p, points[i - 1]!));
  if (points.length > 3 && same(points[0]!, points.at(-1)!)) points.pop();

  const box = boxAround(points);
  if (wide(box) < 4 || tall(box) < 3) return null;
  // Two corners, or the four of a box, stand for the oval in it.
  const corners = points.every(
    ([x, y]) =>
      (x === box[0] || x === box[2]) && (y === box[1] || y === box[3]),
  );
  if (points.length < 3 || (points.length === 4 && corners)) {
    return ovalIn(box, 16);
  }
  return crossed(points) ? inTurn(points) : points;
}

function crossed(points: Point[]) {
  const side = (a: Point, b: Point, c: Point) =>
    Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  const count = points.length;
  for (let i = 0; i < count; i += 1) {
    for (let j = i + 2; j < count; j += 1) {
      if (i === 0 && j === count - 1) continue;
      const [a, b] = [points[i]!, points[i + 1]!];
      const [c, d] = [points[j]!, points[(j + 1) % count]!];
      if (
        side(a, b, c) * side(a, b, d) < 0 &&
        side(c, d, a) * side(c, d, b) < 0
      ) {
        return true;
      }
    }
  }
  return false;
}

// The points in their order around the middle: a line that doesn't cross
// itself.
function inTurn(points: Point[]) {
  const [x, y] = middle(boxAround(points));
  const turn = (p: Point) => Math.atan2(p[1] - y, p[0] - x);
  return [...points].sort((a, b) => turn(a) - turn(b));
}

const swapped = (ring: Point[]) => ring.map(([x, y]): Point => [y, x]);

// Whether y came first in some rings, told by where those parts were seen
// before: the same for all of one answer.
function yFirst(rings: { ring: Point[]; near: Box }[]) {
  const fit = (turn: boolean) =>
    rings.reduce(
      (sum, { ring, near }) =>
        sum + shared(boxAround(turn ? swapped(ring) : ring), near),
      0,
    );
  return rings.length > 0 && fit(true) > fit(false) + 0.12 * rings.length;
}

// How far a ring is from a box, as a share of the box's size.
function away(ring: Point[], box: Box) {
  const [ax, ay] = middle(boxAround(ring));
  const [bx, by] = middle(box);
  return Math.hypot(ax - bx, ay - by) / Math.max(1, long(box));
}

// The eyes of a close-up, each matched to the one seen before by where it is,
// not by the order they came in. Null for one that wasn't given again.
export function readEyes(answer: JSONValue, near: Box[]): (Point[] | null)[] {
  const from = jsonIn(answer);
  const given = isObject(from) ? (named(from, "eyes") ?? eyesIn(from)) : from;
  const alone =
    typeof given === "string" ||
    (Array.isArray(given) && typeof given[0] === "number");
  let rings = (alone ? [given] : listed(given))
    .map(readEdge)
    .filter((ring) => ring !== null);
  // Two eyes are judged by the box around both.
  const known =
    rings.length > 1 && near.length > 1
      ? [{ ring: rings.flat(), near: union(near) }]
      : rings.map((ring) => ({
          ring,
          near: near.reduce((a, b) => (away(ring, b) < away(ring, a) ? b : a)),
        }));
  if (yFirst(known)) rings = rings.map(swapped);

  const out = near.map((): Point[] | null => null);
  const nearest = (box: Box) => Math.min(...rings.map((r) => away(r, box)));
  // The one that is surest to have an answer chooses first.
  const order = near
    .map((_, i) => i)
    .sort((a, b) => nearest(near[a]!) - nearest(near[b]!));
  const left = new Set(rings);
  for (const i of order) {
    let least = 1.6;
    for (const ring of left) {
      const off = away(ring, near[i]!);
      if (off < least) [least, out[i]] = [off, ring];
    }
    if (out[i]) left.delete(out[i]);
  }
  return out;
}

// The eyes of the picture that shows each in its own half. A model may count
// the lower half from its own top.
export function readFine(answer: JSONValue, near: Box[]): (Point[] | null)[] {
  if (near.length < 2) return readEyes(answer, near);
  const from = jsonIn(answer);
  const rings = listed(isObject(from) ? named(from, "eyes") : from)
    .slice(0, 2)
    .map(readEdge);
  return near.map((box, i) => {
    const own = rings[i];
    const moved = (by: number) => own?.map(([x, y]): Point => [x, y + by]);
    const ways = [
      own,
      rings[1 - i],
      moved(SHEET / 2),
      moved(-SHEET / 2),
      own && swapped(own),
    ];
    return (
      ways.find((ring) => ring && shared(boxAround(ring), box) > 0.15) ?? null
    );
  });
}

// Nose and mouth of a close-up. Null for one that isn't there after all, which
// is not the same as one the answer doesn't mention or can't be read for.
export function readMouth(
  answer: JSONValue,
  near: { mouth: Box | null; nose: Box | null },
): { mouth?: Point[] | null; nose?: Point[] | null } {
  const from = jsonIn(answer);
  if (!isObject(from)) return {};
  const ringIn = (value: Json) =>
    value === null || value === "" ? null : (readEdge(value) ?? undefined);
  const mouth = ringIn(named(from, "mouth", "lips"));
  const nose = ringIn(named(from, "nose"));
  const known = [
    { ring: mouth, near: near.mouth },
    { ring: nose, near: near.nose },
  ].flatMap(({ ring, near }) => (ring && near ? [{ ring, near }] : []));
  return yFirst(known)
    ? { mouth: mouth && swapped(mouth), nose: nose && swapped(nose) }
    : { mouth, nose };
}

// What a model says about a mark: that it is right, or what would be. A null
// ring: there is no such part.
type Verdict = { right: true } | { right: false; ring: Point[] | null };
export interface Checked {
  verdicts: Map<string, Verdict>;
  missing: { part: "eye" | "mouth" | "nose"; ring: Point[] }[];
}

export function readCheck(
  answer: JSONValue,
  marks: { tag: string; box: Box }[],
): Checked {
  const from = jsonIn(answer);
  const given = isObject(from)
    ? (named(from, "marks", "checks") ?? from)
    : from;
  const about = new Map<string, JsonObject>();
  const note = (tag: string | null, one: Json) => {
    if (tag && isObject(one)) about.set(tag.trim().toUpperCase(), one);
  };
  if (Array.isArray(given)) {
    for (const one of given) {
      if (isObject(one)) note(textOf(one, "tag", "name", "label", "id"), one);
    }
  } else if (isObject(given)) {
    for (const [tag, one] of Object.entries(given)) note(tag, one);
  }

  const verdicts: Checked["verdicts"] = new Map();
  for (const { tag, box } of marks) {
    const one = about.get(tag);
    if (!one) continue;
    if (named(one, "gone", "absent") === true) {
      verdicts.set(tag, { right: false, ring: null });
    } else if (named(one, "right", "ok", "correct") === true) {
      verdicts.set(tag, { right: true });
    } else {
      const ring = readEdge(named(one, "points", "polygon", "corrected"));
      // Wrong, without saying what would be right, is of no use.
      if (!ring) continue;
      const turn = yFirst([{ ring, near: box }]);
      verdicts.set(tag, { right: false, ring: turn ? swapped(ring) : ring });
    }
  }

  const missing = listed(isObject(from) ? named(from, "missing") : null);
  return {
    verdicts,
    missing: missing.flatMap((one) => {
      const name = isObject(one) ? textOf(one, "part", "name", "label") : null;
      const part = (["eye", "mouth", "nose"] as const).find((part) =>
        name?.toLowerCase().includes(part),
      );
      const ring = readEdge(one);
      return ring && part ? [{ part, ring }] : [];
    }),
  };
}
