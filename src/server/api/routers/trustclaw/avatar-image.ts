// The most an avatar's picture may weigh. The editor sends a 512px square,
// which is a tenth of this.
export const MAX_AVATAR_BYTES = 700_000;
// How many uploaded avatars one person can keep.
export const MAX_AVATARS = 24;

const DATA_URL =
  /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

const SIGNATURES: Record<string, (bytes: Uint8Array) => boolean> = {
  "image/png": (b) =>
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/webp": (b) =>
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50,
};

export interface AvatarImage {
  mimeType: string;
  data: Uint8Array<ArrayBuffer>;
}

// Reads the picture out of the data URL the editor sends. Null unless it is
// a PNG, JPEG or WebP that says so in its first bytes and fits the limit.
export function decodeAvatarImage(dataUrl: string): AvatarImage | null {
  const match = DATA_URL.exec(dataUrl);
  if (!match) return null;
  const [, mimeType, encoded] = match;
  if (!mimeType || !encoded) return null;
  if (encoded.length > (MAX_AVATAR_BYTES * 4) / 3 + 4) return null;
  const data = new Uint8Array(Buffer.from(encoded, "base64"));
  if (data.length < 16 || data.length > MAX_AVATAR_BYTES) return null;
  if (!SIGNATURES[mimeType]?.(data)) return null;
  return { mimeType, data };
}
