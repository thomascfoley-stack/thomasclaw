import { nearestOn, type Outline } from "~/lib/live-avatar/outline";
import { fitRig, type AvatarRig, type Sway } from "~/lib/live-avatar/rig";
import type { Frame } from "./avatar-frame";
import type { Photo } from "./avatar-upload";
import type { DrawnFace, FoundPart, Pixels } from "./drawing-parts";
import type { Answer, Question } from "./drawing-worker";
import { inWorker, NoWorker } from "./in-worker";

// What the finder has learned. Browsers keep it for a year, so its name has the
// start of the file's SHA-256 in it.
const LEARNED = "/face/drawing-02034963.bin";
// Larger pictures are looked at this large.
const MOST = 1024;

export interface FoundDrawing {
  // How sure it is that the face is marked as it should be, with nothing
  // missing or made up: 0 to 1.
  sure: number;
  // The face as a rig on a square of the photo.
  rigOn: (frame: Frame) => AvatarRig;
}

const ask = inWorker<Question, Answer>(
  () =>
    new Worker(new URL("./drawing-worker.ts", import.meta.url), {
      type: "module",
    }),
);

// The same in the page, which gets to draw between one look and the next.
async function inPage({ url, pixels }: Question) {
  const [{ loadNet }, { readDrawing }] = await Promise.all([
    import("./drawing-net"),
    import("./drawing-parts"),
  ]);
  const rest = () => new Promise<void>((done) => setTimeout(done));
  const net = await loadNet(url);
  return pixels ? readDrawing(net, pixels, rest) : null;
}

async function read(pixels?: Pixels) {
  const question = { url: new URL(LEARNED, location.href).href, pixels };
  try {
    return (await ask(question)).found;
  } catch (error) {
    if (error instanceof NoWorker) return inPage(question);
    throw error;
  }
}

// Fetches what the finder has learned, so that it is there when a picture
// comes.
export const loadDrawing = () => read();

function pixelsOf(photo: Photo): Pixels {
  const scale = Math.min(1, MOST / Math.max(photo.width, photo.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(2, Math.round(photo.width * scale));
  canvas.height = Math.max(2, Math.round(photo.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No canvas");
  context.imageSmoothingQuality = "high";
  context.drawImage(photo, 0, 0, canvas.width, canvas.height);
  const { data, width, height } = context.getImageData(
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return { data, width, height };
}

// The face of a drawing, a toy, an animal or a creature as a rig on a square
// of the picture it was found in.
export function drawnRig(
  found: DrawnFace,
  photo: { width: number; height: number },
  { x, y, side }: Frame,
): AvatarRig {
  const across = (value: number) => (value * photo.width - x) / side;
  const down = (value: number) => (value * photo.height - y) / side;
  const oval = ({ cx, cy, rx, ry }: Omit<FoundPart, "outline" | "sure">) => ({
    cx: across(cx),
    cy: down(cy),
    rx: (rx * photo.width) / side,
    ry: (ry * photo.height) / side,
  });
  const part = ({ outline, ...box }: FoundPart) => ({
    ...oval(box),
    outline: outline.map((ring) =>
      ring.map((value, i) => (i % 2 === 0 ? across(value) : down(value))),
    ) as Outline,
  });
  const head = oval(found.head);
  const sway = (of: FoundPart, name: string, hand = false): Sway => {
    const own = part(of);
    const from = nearestOn(own.outline, head.cx, head.cy);
    const sided = `${own.cx < head.cx ? "Left" : "Right"} ${name}`;
    return {
      ...own,
      label: name === "hair" ? "Hair" : sided,
      ax: from.x,
      ay: from.y,
      ...(hand && { hand }),
    };
  };
  return fitRig({
    head,
    eyes: found.eyes.map(part),
    mouth: found.mouth && part(found.mouth),
    nose: found.nose && part(found.nose),
    sways: [
      ...found.ears.map((ear) => sway(ear, "ear")),
      ...found.hair.map((lock) => sway(lock, "hair")),
      ...found.hands.map((hand) => sway(hand, "hand", true)),
    ],
    energy: 1,
  });
}

// Finds the face in anything that isn't quite a person: a drawing, a toy, an
// animal, a creature. Null when there is none to be seen.
export async function findDrawing(photo: Photo): Promise<FoundDrawing | null> {
  const found = await read(pixelsOf(photo));
  return (
    found && {
      sure: found.sure,
      rigOn: (frame) => drawnRig(found, photo, frame),
    }
  );
}
