const KEPT = 48;
const cache = new Map<string, Promise<Uint8ClampedArray | null>>();

async function read(src: string, side: number) {
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = src;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, side, side);
    return context.getImageData(0, 0, side, side).data;
  } catch {
    return null;
  }
}

// A picture's pixels (RGBA) scaled to a square of `side`, or null when it
// can't be read. Kept, so the same avatar shown in several places is
// decoded once.
export function loadAvatarPixels(
  src: string,
  side: number,
): Promise<Uint8ClampedArray | null> {
  const key = `${side}\n${src}`;
  const kept = cache.get(key);
  if (kept) return kept;
  const reading = read(src, side).then((pixels) => {
    if (!pixels) cache.delete(key);
    return pixels;
  });
  cache.set(key, reading);
  if (cache.size > KEPT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return reading;
}
