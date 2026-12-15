import type { Frame } from "./avatar-frame";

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

export async function readPhoto(file: File): Promise<Photo> {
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

// Cuts a square out of a photo and turns it into what gets stored: scaled to
// AVATAR_SIDE, as a data URL.
export function cutPhoto(photo: Photo, { x, y, side }: Frame): string {
  const { canvas, context } = sheetOf(AVATAR_SIDE, AVATAR_SIDE);
  const scale = AVATAR_SIDE / side;
  context.drawImage(
    photo,
    -x * scale,
    -y * scale,
    photo.width * scale,
    photo.height * scale,
  );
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

// A saved avatar's picture as a data URL, the form the face finder takes.
export async function savedAvatarImage(id: string): Promise<string> {
  const response = await fetch(avatarSrc(id));
  if (!response.ok) throw new Error("The picture couldn't be loaded");
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("The picture couldn't be read"));
    reader.onerror = () => reject(new Error("The picture couldn't be read"));
    reader.readAsDataURL(blob);
  });
}
