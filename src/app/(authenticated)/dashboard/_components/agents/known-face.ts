import type { AvatarRig } from "~/lib/live-avatar/rig";
import { wholeFrame, type Frame } from "./avatar-frame";
import {
  facesIn,
  inCrop,
  mergeFaces,
  netOf,
  onPhoto,
  personIn,
  pointsIn,
  type Crop,
  type Face,
  type Mask,
  type Point,
} from "./known-face-nets";
import { axesOf, headCrop, rigOf, shapesOf } from "./known-face-rig";

type Photo = HTMLCanvasElement;

export interface KnownFace {
  // How sure it is that this is a face like a person's, with its parts where
  // they are marked: 0 to 1.
  sure: number;
  // The face as a rig on a square of the photo.
  rigOn: (frame: Frame) => AvatarRig;
}

// Below this nothing is said about a face.
const HINT = 0.1;

// The least a network has to say for a place to be looked at more closely.
const MAYBE = 0.35;
const LIKELY = 0.6;

// From this many pixels along its longer side a photo is worth looking at in
// pieces.
const CLOSE_UPS = 800;

// A crop of the photo at the size a network takes. Past the edges of the
// photo it is black.
function look(photo: Photo, { cx, cy, side, angle }: Crop, size: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No canvas");
  const scale = size / side;
  context.imageSmoothingQuality = "high";
  context.fillRect(0, 0, size, size);
  context.translate(size / 2, size / 2);
  context.scale(scale, scale);
  context.rotate(-angle);
  context.translate(-cx, -cy);
  context.drawImage(photo, 0, 0);
  return context.getImageData(0, 0, size, size).data;
}

// The piece of the photo that is in a frame.
function pieceIn(photo: Photo, { x, y, side }: Frame) {
  const left = Math.max(0, x);
  const top = Math.max(0, y);
  return {
    left,
    top,
    width: Math.min(photo.width, x + side) - left,
    height: Math.min(photo.height, y + side) - top,
  };
}

// Every face in there that a network is at least a little sure of.
async function facesOf(photo: Photo, within: Frame): Promise<Face[]> {
  const [near, far] = await Promise.all([netOf("close"), netOf("faces")]);
  const { left, top, width, height } = pieceIn(photo, within);
  const { x, y, side } = within;
  const whole: Crop = { cx: x + side / 2, cy: y + side / 2, side, angle: 0 };
  const ask = async (net: typeof near, crop: Crop) => {
    const size = net.inputShape[1]!;
    return facesIn(net, look(photo, crop, size), crop, MAYBE);
  };
  let faces = mergeFaces([
    ...(await ask(near, whole)),
    ...(await ask(far, whole)),
  ]);
  const clear = () => faces.some(({ score }) => score >= LIKELY);
  if (clear()) return faces;

  // Not seen at a glance: closer, in pieces that overlap. A small picture has
  // nothing more to show up close.
  const part = Math.max(Math.min(width, height), side / 2) * 0.62;
  const along = (size: number) => {
    const count = Math.max(1, Math.ceil((size - part) / (part * 0.7)) + 1);
    return Array.from({ length: count }, (_, i) =>
      count === 1 ? size / 2 : part / 2 + ((size - part) * i) / (count - 1),
    );
  };
  for (const down of side < CLOSE_UPS ? [] : along(height)) {
    for (const across of along(width)) {
      const crop = { cx: left + across, cy: top + down, side: part, angle: 0 };
      faces = mergeFaces([...faces, ...(await ask(far, crop))]);
    }
  }
  if (clear()) return faces;

  // Lying on its side or upside down, or larger than the photo.
  for (const angle of [Math.PI / 2, -Math.PI / 2, Math.PI]) {
    faces = mergeFaces([...faces, ...(await ask(near, { ...whole, angle }))]);
  }
  if (clear()) return faces;
  return mergeFaces([
    ...faces,
    ...(await ask(near, { ...whole, side: side * 1.5 })),
  ]);
}

// The square around a face that the points are looked for in: what the
// network was taught on, half as large again as the face and upright.
function around(points: Point[], angle: number): Crop {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const across = points.map(({ x, y }) => x * cos + y * sin);
  const down = points.map(({ x, y }) => y * cos - x * sin);
  const [x0, x1] = [Math.min(...across), Math.max(...across)];
  const [y0, y1] = [Math.min(...down), Math.max(...down)];
  const u = (x0 + x1) / 2;
  const v = (y0 + y1) / 2;
  return {
    cx: u * cos - v * sin,
    cy: u * sin + v * cos,
    side: 1.5 * Math.max(x1 - x0, y1 - y0),
    angle,
  };
}

interface Traced {
  points: Point[];
  // How sure the points network is that it was shown a face, 0 to 1.
  score: number;
  // How far apart two looks put the parts, in heights of the face.
  apart: number;
  // The same of the eye that moved the most.
  loose: number;
}

const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

const mean = (values: number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

// The corners of each eye and its lids, the tip of the nose, the mouth, the
// chin.
const PLACES = [33, 133, 159, 145, 362, 263, 386, 374, 1, 61, 291, 13, 14, 152];

// The points of one face. The second look is centred on what the first one
// found; the third sees the same a little moved and turned. On a face
// like the ones it was taught, the network puts every part in the same place.
async function trace(photo: Photo, face: Face): Promise<Traced> {
  const net = await netOf("points");
  const ask = async (crop: Crop) => {
    return pointsIn(net, look(photo, crop, net.inputShape[1]!), crop);
  };
  const [left, right] = face.marks;
  const first = await ask({
    cx: (face.x0 + face.x1) / 2,
    cy: (face.y0 + face.y1) / 2,
    side: 1.5 * Math.max(face.x1 - face.x0, face.y1 - face.y0),
    angle: Math.atan2(right!.y - left!.y, right!.x - left!.x),
  });
  if (first.score < 0.1) return { ...first, apart: 1, loose: 1 };
  const crop = around(first.points, axesOf(first.points).angle);
  const second = await ask(crop);
  const third = await ask({
    cx: crop.cx + 0.03 * crop.side,
    cy: crop.cy - 0.03 * crop.side,
    side: crop.side * 1.04,
    angle: crop.angle + 0.12,
  });
  const { tall } = axesOf(second.points);
  const moved = PLACES.map(
    (p) => far(second.points[p]!, third.points[p]!) / tall,
  );
  return {
    points: second.points.map(({ x, y }, p) => ({
      x: (x + third.points[p]!.x) / 2,
      y: (y + third.points[p]!.y) / 2,
    })),
    score: (second.score + third.score) / 2,
    apart: mean(moved),
    loose: Math.max(mean(moved.slice(0, 4)), mean(moved.slice(4, 8))),
  };
}

// What the network that looks for faces says when it is shown just this one,
// near and from further off. It is surer of a person than of anything drawn.
async function secondOpinion(photo: Photo, points: Point[]) {
  const net = await netOf("close");
  const size = net.inputShape[1]!;
  const { middle, tall, angle } = axesOf(points);
  let total = 0;
  for (const part of [0.35, 0.55]) {
    const crop = { cx: middle.x, cy: middle.y, side: tall / part, angle };
    const all = await facesIn(net, look(photo, crop, size), crop, 0.05);
    const found = all
      .filter(({ x0, x1, y0, y1 }) => {
        const at = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
        return far(at, middle) < 0.5 * tall;
      })
      .map(({ score }) => score);
    total += Math.max(0, ...found);
  }
  return total / 2;
}

const between = (low: number, high: number, value: number) =>
  Math.min(1, Math.max(0, (value - low) / (high - low)));

// How much a face asks to be the one: a large one in the middle the most, and
// one that isn't in there not at all.
function pullOf(piece: ReturnType<typeof pieceIn>, face: Face) {
  const { x0, y0, x1, y1, score } = face;
  const across = ((x0 + x1) / 2 - piece.left) / piece.width;
  const down = ((y0 + y1) / 2 - piece.top) / piece.height;
  if (Math.min(across, down) < 0 || Math.max(across, down) > 1) return 0;
  const away = Math.hypot(across - 0.5, down - 0.45);
  return (x1 - x0) * (1 - 0.6 * Math.min(1, away / 0.6)) * Math.sqrt(score);
}

// Nothing is past the edges of the photo, whatever a network makes of the
// black there.
function offPhoto(photo: Photo, mask: Mask): Mask {
  const { side, crop, cover } = mask;
  for (let i = 0; i < cover.length; i += 1) {
    const col = i % side;
    const { x, y } = onPhoto(
      crop,
      (col + 0.5) / side,
      ((i - col) / side + 0.5) / side,
    );
    if (x < 0 || y < 0 || x > photo.width || y > photo.height) cover[i] = 0;
  }
  return mask;
}

// How far the tip of the nose is past the edge of the face, in widths of the
// face: more than 0 on a head seen from the side.
function pastEdge(points: Point[]) {
  const upright = { cx: 0, cy: 0, side: 1, angle: axesOf(points).angle };
  const [left, tip, right] = [234, 1, 454].map(
    (p) => inCrop(upright, points[p]!).x,
  );
  const at = (tip! - left!) / (right! - left!);
  return Math.max(0, -at, at - 1);
}

// The network marks two eyes whatever there is to see. When one moves this much
// between two looks, it is often behind hair or dark glasses, so it can't be
// sure of the face then.
const LOOSE = 0.018;
const HALF_SEEN = 0.65;

// How sure it is that the points are those of a face, and all there to be seen.
async function sureOf(photo: Photo, traced: Traced) {
  const { points, score, apart, loose } = traced;
  const clear =
    score *
    between(0.06, 0.02, apart) *
    // A profile's edges are the picture's to say, not the network's.
    between(0.6, 0.1, pastEdge(points));
  if (clear < HINT) return 0;
  const sure = clear * between(0.55, 0.9, await secondOpinion(photo, points));
  return loose > LOOSE ? Math.min(sure, HALF_SEEN) : sure;
}

// The first network sees a face that is upside down too, but not that it is.
// So below this a face is tried the other way up as well.
const DOUBT = 0.7;

const turnedOver = (face: Face): Face => {
  const [left, right, ...rest] = face.marks;
  return { ...face, marks: [right!, left!, ...rest] };
};

// Fetches the networks, so that they are there when a photo comes.
export const loadKnownFace = () =>
  Promise.allSettled([
    netOf("close"),
    netOf("faces"),
    netOf("points"),
    netOf("person"),
  ]);

// The face in a photo, or in a frame of it, that is most likely meant. Null
// when there is none that it knows, as with most animals and creatures.
export async function findKnownFace(
  photo: Photo,
  within: Frame = wholeFrame(photo),
): Promise<KnownFace | null> {
  const piece = pieceIn(photo, within);
  const faces = (await facesOf(photo, within))
    .map((face) => ({ face, pull: pullOf(piece, face) }))
    .filter(({ pull }) => pull > 0)
    .sort((a, b) => b.pull - a.pull)
    .slice(0, 4);
  let best: (Traced & { face: Face }) | null = null;
  for (const { face } of faces) {
    const traced = await trace(photo, face);
    if (!best || traced.score > best.score + 0.3) best = { ...traced, face };
    if (best.score > 0.5) break;
  }
  if (!best) return null;
  let { points } = best;
  let sure = await sureOf(photo, best);
  if (sure < DOUBT) {
    const over = await trace(photo, turnedOver(best.face));
    const other = await sureOf(photo, over);
    if (other > sure) [points, sure] = [over.points, other];
  }
  if (sure < HINT) return null;

  const crop = headCrop(points);
  const person = await netOf("person");
  const who = await personIn(
    person,
    look(photo, crop, person.inputShape[1]!),
    crop,
  );
  const shapes = shapesOf(points, offPhoto(photo, who));
  return { sure, rigOn: (frame) => rigOf(shapes, frame) };
}
