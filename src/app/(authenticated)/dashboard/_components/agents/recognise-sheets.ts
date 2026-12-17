import {
  MARKS,
  type MarkTag,
} from "~/server/api/routers/trustclaw/readAvatarPart.schema";
import type { Frame } from "./avatar-frame";
import type { Photo } from "./avatar-upload";
import { SHEET, toSheet, type Point } from "./recognise-shapes";

// The pictures a model gets to look at, as data URLs.

function blank(side: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = side;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No canvas");
  context.imageSmoothingQuality = "high";
  return context;
}

// The server takes pictures of up to 700,000 bytes. Only a photo that is all
// noise doesn't fit at the first try.
const MOST_WRITTEN = 930_000;

function written({ canvas }: CanvasRenderingContext2D) {
  const url = canvas.toDataURL("image/jpeg", 0.92);
  return url.length <= MOST_WRITTEN ? url : canvas.toDataURL("image/jpeg", 0.6);
}

// A square of the photo, with lines to read positions from.
export function lookSheet(photo: Photo, frame: Frame): string {
  const context = cut(photo, frame);
  drawGrid(context);
  return written(context);
}

// Two pieces of the photo, each twice as wide as tall, one above the other:
// both eyes, far more enlarged than in a picture that holds them together.
// Each frame's side is how wide its piece is.
export function pairSheet(photo: Photo, upper: Frame, lower: Frame): string {
  const context = blank(SHEET);
  const half = SHEET / 2;
  for (const [frame, y] of [
    [upper, 0],
    [lower, half],
  ] as const) {
    const { canvas } = cut(photo, frame);
    context.drawImage(canvas, 0, 0, SHEET, half, 0, y, SHEET, half);
  }
  drawGrid(context);
  context.fillStyle = "#000";
  context.fillRect(0, half - 4, SHEET, 8);
  return written(context);
}

export interface Mark {
  tag: MarkTag;
  // In the photo's pixels.
  ring: Point[];
}

// A square of the photo with marks drawn on it, for the model to check.
export function marksSheet(photo: Photo, frame: Frame, marks: Mark[]): string {
  const context = cut(photo, frame);
  drawGrid(context);
  for (const { tag, ring } of marks) {
    const { colour } = MARKS[tag];
    const points = ring.map(toSheet(frame));
    context.beginPath();
    for (const [x, y] of points) context.lineTo(x, y);
    context.closePath();
    context.lineJoin = "round";
    context.strokeStyle = "rgba(0,0,0,0.55)";
    context.lineWidth = 4;
    context.stroke();
    context.strokeStyle = colour;
    context.lineWidth = 2;
    context.stroke();
    // Its name beside it, off the part itself.
    const right = points.reduce((a, b) => (b[0] > a[0] ? b : a));
    const x = Math.min(SHEET - 16, right[0] + 18);
    const y = Math.min(SHEET - 16, Math.max(16, right[1]));
    context.font = "700 20px ui-sans-serif, system-ui, Arial, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "rgba(0,0,0,0.7)";
    context.fillRect(x - 12, y - 13, 24, 26);
    context.fillStyle = colour;
    context.fillText(tag, x, y + 1);
  }
  return written(context);
}

// The pixels of a square of the photo, scaled to `side`.
export function pixelsOf(photo: Photo, frame: Frame, side: number): ImageData {
  const context = blank(side);
  context.drawImage(cut(photo, frame).canvas, 0, 0, side, side);
  return context.getImageData(0, 0, side, side);
}

function cut(photo: Photo, { x, y, side }: Frame) {
  const context = blank(SHEET);
  // What is see-through or past the edge, which models take for black.
  context.fillStyle = "#d4d4d4";
  context.fillRect(0, 0, SHEET, SHEET);
  const scale = SHEET / side;
  const at = [-x, -y, photo.width, photo.height].map((v) => v * scale);
  const [left, top, wide, tall] = at as [number, number, number, number];
  context.drawImage(photo, left, top, wide, tall);
  brighten(context, left, top, left + wide, top + tall);
  return context;
}

// A picture whose tones lie closer together than this is too dark or too pale
// to see an eyelid in. They are spread out, at most this many times.
const FLAT = 150;
const MOST_GAIN = 5;

function brighten(
  context: CanvasRenderingContext2D,
  ...[left, top, right, bottom]: [number, number, number, number]
) {
  const x = Math.max(0, Math.floor(left));
  const y = Math.max(0, Math.floor(top));
  const wide = Math.min(SHEET, Math.ceil(right)) - x;
  const tall = Math.min(SHEET, Math.ceil(bottom)) - y;
  if (wide < 8 || tall < 8) return;
  const piece = context.getImageData(x, y, wide, tall);
  const { data } = piece;
  const tones = new Uint32Array(256);
  let count = 0;
  // Every seventh pixel tells enough.
  for (let i = 0; i < data.length; i += 4 * 7) {
    const tone = 0.3 * data[i]! + 0.59 * data[i + 1]! + 0.11 * data[i + 2]!;
    tones[Math.round(tone)]! += 1;
    count += 1;
  }
  const toneAt = (share: number) => {
    let seen = 0;
    return tones.findIndex((some) => (seen += some) >= share * count);
  };
  const low = toneAt(0.01);
  const high = toneAt(0.99);
  if (high - low >= FLAT) return;
  const gain = Math.min(MOST_GAIN, 225 / Math.max(1, high - low));
  const centre = (low + high) / 2;
  for (let i = 0; i < data.length; i += 4) {
    for (let k = i; k < i + 3; k += 1) {
      data[k] = 128 + (data[k]! - centre) * gain;
    }
  }
  context.putImageData(piece, x, y);
}

// Thin lines every 100 with their numbers at all four edges: faint enough to
// see an eyelid through.
function drawGrid(context: CanvasRenderingContext2D) {
  const steps = Array.from({ length: 9 }, (_, i) => (i + 1) * 100);
  context.lineWidth = 1;
  for (const at of steps) {
    for (const [line, colour] of [
      [at + 0.5, "rgba(255,255,255,0.42)"],
      [at + 1.5, "rgba(0,0,0,0.3)"],
    ] as const) {
      context.strokeStyle = colour;
      context.beginPath();
      context.moveTo(line, 0);
      context.lineTo(line, SHEET);
      context.moveTo(0, line);
      context.lineTo(SHEET, line);
      context.stroke();
    }
  }
  const size = 17;
  context.font = `600 ${size}px ui-sans-serif, system-ui, Arial, sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  const label = (text: string, x: number, y: number) => {
    const wide = context.measureText(text).width + size * 0.5;
    context.fillStyle = "rgba(0,0,0,0.62)";
    context.fillRect(x - wide / 2, y - size * 0.65, wide, size * 1.3);
    context.fillStyle = "#fff";
    context.fillText(text, x, y + 0.5);
  };
  for (const at of steps) {
    const text = String(at);
    label(text, at, size * 0.75);
    label(text, at, SHEET - size * 0.75);
    label(text, size * 1.15, at);
    label(text, SHEET - size * 1.15, at);
  }
}
