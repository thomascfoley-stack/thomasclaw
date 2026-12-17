import type { Picture } from "~/lib/live-avatar/snap";
import type { Frame } from "./avatar-frame";
import { loadAvatarPixels } from "./live-avatar-pixels";

// The side, in pixels, of the square an uploaded picture is kept at.
export const AVATAR_SIDE = 512;

// Where an uploaded avatar's picture is served from.
export const avatarSrc = (id: string) => `/api/avatar/${id}`;

// A picture the user chose, the right way up.
export type Photo = HTMLCanvasElement;

// Photos are kept no larger than this while they are being worked on; a
// phone's are far larger than a face needs.
const MOST = 2560;
// The longest PNG data URL that fits within what saveAvatar takes.
const MOST_PNG = 900_000;

function sheetOf(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas");
  context.imageSmoothingQuality = "high";
  return { canvas, context };
}

export async function readPhoto(file: Blob): Promise<Photo> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MOST / Math.max(bitmap.width, bitmap.height));
    const { canvas, context } = sheetOf(
      Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale)),
    );
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    bitmap.close();
  }
}

function squareOf(photo: Photo, { x, y, side }: Frame, size: number) {
  const sheet = sheetOf(size, size);
  const scale = size / side;
  sheet.context.drawImage(
    photo,
    -x * scale,
    -y * scale,
    photo.width * scale,
    photo.height * scale,
  );
  return sheet;
}

// A square of a photo, as a photo of its own.
export const pieceOf = (photo: Photo, frame: Frame): Photo =>
  squareOf(photo, frame, Math.max(1, Math.round(frame.side))).canvas;

// Cuts a square out of a photo and turns it into what gets stored: scaled to
// AVATAR_SIDE, as a data URL.
export function cutPhoto(photo: Photo, frame: Frame): string {
  const { canvas, context } = squareOf(photo, frame, AVATAR_SIDE);
  const webp = canvas.toDataURL("image/webp", 0.92);
  if (webp.startsWith("data:image/webp")) return webp;
  // Safari can't write WebP, and a busy photo as a PNG is too large to save.
  const png = canvas.toDataURL("image/png");
  if (png.length <= MOST_PNG) return png;
  // A JPEG has no see-through parts; on white they don't turn black.
  context.globalCompositeOperation = "destination-over";
  context.fillStyle = "#fff";
  context.fillRect(0, 0, AVATAR_SIDE, AVATAR_SIDE);
  return canvas.toDataURL("image/jpeg", 0.92);
}

// A saved avatar's picture, the form the face finder takes.
export async function savedAvatarPhoto(id: string): Promise<Photo> {
  const response = await fetch(avatarSrc(id));
  if (!response.ok) throw new Error("The picture couldn't be loaded");
  return readPhoto(await response.blob());
}

// The pixels that shapes are fitted to, or null when the picture can't be read.
export async function loadPicture(src: string): Promise<Picture | null> {
  const pixels = await loadAvatarPixels(src, AVATAR_SIDE);
  return pixels && { pixels, side: AVATAR_SIDE };
}
