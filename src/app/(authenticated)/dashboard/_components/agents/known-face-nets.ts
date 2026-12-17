import { inWorker, NoWorker } from "./in-worker";
import { loadNet } from "./tflite";

// Four small networks by Google (MediaPipe, Apache 2.0) in public/face. Browsers
// keep them for a year, so each name has the start of its file's SHA-256 in it:
// another version needs another name.
export const FILES = {
  // Where the faces in a photo are: large ones, however they are turned.
  close: "/face/close-3bc182eb.tflite",
  // The same down to small ones far away.
  faces: "/face/faces-99bf9494.tflite",
  // Where 478 points of one face are.
  points: "/face/points-c7d54204.tflite",
  // Which pixels of a picture are a person, with what they wear.
  person: "/face/person-8d13b7fa.tflite",
};

type NetName = keyof typeof FILES;

// A network that can be asked, wherever it runs.
export interface AskNet {
  inputShape: number[];
  // The input is handed over: it is empty afterwards.
  run: (input: Float32Array) => Promise<Float32Array[]>;
}

// What known-face-worker.ts is asked and what it answers.
export interface Question {
  url: string;
  // Without it, the network is only loaded.
  input?: Float32Array;
}
export interface Answer {
  shape?: number[];
  outputs?: Float32Array[];
}

const ask = inWorker<Question, Answer>(
  () =>
    new Worker(new URL("./known-face-worker.ts", import.meta.url), {
      type: "module",
    }),
);

const loading = new Map<NetName, Promise<AskNet>>();

async function inPage(url: string): Promise<AskNet> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} couldn't be loaded`);
  const net = loadNet(await response.arrayBuffer());
  return {
    inputShape: net.inputShape,
    run: async (input) => {
      await new Promise((done) => setTimeout(done));
      // Copies: the next run writes over them.
      return net.run(input).map((output) => output.slice());
    },
  };
}

async function load(from: string): Promise<AskNet> {
  const url = new URL(from, location.href).href;
  try {
    const { shape } = await ask({ url });
    return {
      inputShape: shape!,
      run: async (input) =>
        (await ask({ url, input }, [input.buffer])).outputs!,
    };
  } catch (error) {
    if (error instanceof NoWorker) return inPage(url);
    throw error;
  }
}

// Loads a network once; a failed download is tried again the next time.
export function netOf(name: NetName): Promise<AskNet> {
  const had = loading.get(name);
  if (had) return had;
  const next = load(FILES[name]);
  loading.set(name, next);
  next.catch(() => loading.delete(name));
  return next;
}

// A square of a photo, in its pixels, that may be turned and may reach past
// the photo's edges.
export interface Crop {
  cx: number;
  cy: number;
  side: number;
  // How far it is turned, in radians.
  angle: number;
}

export interface Point {
  x: number;
  y: number;
}

// A place in a crop (0 to 1 across and down it) back on the photo.
export function onPhoto({ cx, cy, side, angle }: Crop, x: number, y: number) {
  const across = (x - 0.5) * side;
  const down = (y - 0.5) * side;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: cx + across * cos - down * sin,
    y: cy + across * sin + down * cos,
  };
}

// Where a place on the photo is in a crop, 0 to 1 across and down it.
export function inCrop({ cx, cy, side, angle }: Crop, { x, y }: Point): Point {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: ((x - cx) * cos + (y - cy) * sin) / side + 0.5,
    y: ((y - cy) * cos - (x - cx) * sin) / side + 0.5,
  };
}

// How much each pixel of a crop is something, 0 to 1.
export interface Mask {
  crop: Crop;
  side: number;
  cover: Float32Array;
}

export interface Face {
  // How sure the network is, 0 to 1.
  score: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  // The eyes (left in the picture first), the tip of the nose, the mouth and
  // the ears.
  marks: Point[];
}

const sigmoid = (value: number) =>
  1 / (1 + Math.exp(-Math.min(100, Math.max(-100, value))));

const overlap = (a: Face, b: Face) => {
  const wide = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const tall = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (wide <= 0 || tall <= 0) return 0;
  const size = (f: Face) => (f.x1 - f.x0) * (f.y1 - f.y0);
  return (wide * tall) / Math.min(size(a), size(b));
};

// Several answers about the same face become one, the surest counting most.
export function mergeFaces(faces: Face[], shared = 0.35): Face[] {
  const left = [...faces].sort((a, b) => b.score - a.score);
  const merged: Face[] = [];
  while (left.length > 0) {
    const best = left[0]!;
    const same = left.filter((face) => overlap(face, best) > shared);
    same.forEach((face) => left.splice(left.indexOf(face), 1));
    const total = same.reduce((sum, face) => sum + face.score, 0);
    const mean = (of: (face: Face) => number) =>
      same.reduce((sum, face) => sum + of(face) * face.score, 0) / total;
    merged.push({
      score: best.score,
      x0: mean((face) => face.x0),
      y0: mean((face) => face.y0),
      x1: mean((face) => face.x1),
      y1: mean((face) => face.y1),
      marks: best.marks.map((_, i) => ({
        x: mean((face) => face.marks[i]!.x),
        y: mean((face) => face.marks[i]!.y),
      })),
    });
  }
  return merged;
}

// The faces in one crop of the photo, in the photo's pixels. `pixels` is that
// crop, scaled to what the network takes.
export async function facesIn(
  net: AskNet,
  pixels: Uint8ClampedArray,
  crop: Crop,
  least: number,
): Promise<Face[]> {
  const side = net.inputShape[1]!;
  const [boxes, scores] = await net.run(toFloats(pixels, side, -1, 1));
  // One answer per cell of a 48 by 48 grid, or for the close-up network two
  // per cell of a 16 by 16 one and then six per cell of an 8 by 8 one.
  const cellOf = (i: number) => {
    if (scores!.length === 2304) return { grid: 48, cell: i };
    return i < 512
      ? { grid: 16, cell: i >> 1 }
      : { grid: 8, cell: Math.floor((i - 512) / 6) };
  };
  const faces: Face[] = [];
  scores!.forEach((raw, i) => {
    const score = sigmoid(raw);
    if (score < least) return;
    const { grid, cell } = cellOf(i);
    const ax = ((cell % grid) + 0.5) / grid;
    const ay = (Math.floor(cell / grid) + 0.5) / grid;
    const at = (k: number) => boxes![i * 16 + k]! / side;
    const marks = Array.from({ length: 6 }, (_, m) =>
      onPhoto(crop, ax + at(4 + m * 2), ay + at(5 + m * 2)),
    );
    const middle = onPhoto(crop, ax + at(0), ay + at(1));
    const wide = (at(2) * crop.side) / 2;
    const tall = (at(3) * crop.side) / 2;
    faces.push({
      score,
      x0: middle.x - wide,
      y0: middle.y - tall,
      x1: middle.x + wide,
      y1: middle.y + tall,
      marks,
    });
  });
  return mergeFaces(faces);
}

export interface FacePoints {
  // 478 points in the photo's pixels, numbered the way MediaPipe numbers them.
  points: Point[];
  // How sure the network is that it was shown a face, 0 to 1.
  score: number;
}

// The points of the face in a crop that holds little else.
export async function pointsIn(
  net: AskNet,
  pixels: Uint8ClampedArray,
  crop: Crop,
): Promise<FacePoints> {
  const side = net.inputShape[1]!;
  const [places, raw] = await net.run(toFloats(pixels, side, 0, 1));
  const points = Array.from({ length: places!.length / 3 }, (_, i) =>
    onPhoto(crop, places![i * 3]! / side, places![i * 3 + 1]! / side),
  );
  return { points, score: sigmoid(raw![0]!) };
}

// Which pixels of a crop are a person.
export async function personIn(
  net: AskNet,
  pixels: Uint8ClampedArray,
  crop: Crop,
): Promise<Mask> {
  const side = net.inputShape[1]!;
  const [cover] = await net.run(toFloats(pixels, side, 0, 1));
  return { crop, side, cover: cover! };
}

function toFloats(
  pixels: Uint8ClampedArray,
  side: number,
  low: number,
  high: number,
) {
  const scale = (high - low) / 255;
  const floats = new Float32Array(side * side * 3);
  for (let i = 0; i < side * side; i += 1) {
    floats[i * 3] = low + pixels[i * 4]! * scale;
    floats[i * 3 + 1] = low + pixels[i * 4 + 1]! * scale;
    floats[i * 3 + 2] = low + pixels[i * 4 + 2]! * scale;
  }
  return floats;
}
