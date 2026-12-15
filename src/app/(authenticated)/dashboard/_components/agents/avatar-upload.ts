// The side, in pixels, of the square an uploaded picture is kept at.
export const AVATAR_SIDE = 512;

// Where an uploaded avatar's picture is served from.
export const avatarSrc = (id: string) => `/api/avatar/${id}`;

// Turns a picture the user chose into what gets stored: a square cut from
// its middle (a little above the middle of a tall one, where faces tend to
// be), scaled to AVATAR_SIDE, as a data URL.
export async function readAvatarFile(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_SIDE;
    canvas.height = AVATAR_SIDE;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas");
    context.imageSmoothingQuality = "high";
    context.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) * 0.3,
      side,
      side,
      0,
      0,
      AVATAR_SIDE,
      AVATAR_SIDE,
    );
    const webp = canvas.toDataURL("image/webp", 0.92);
    return webp.startsWith("data:image/webp")
      ? webp
      : canvas.toDataURL("image/png");
  } finally {
    bitmap.close();
  }
}
