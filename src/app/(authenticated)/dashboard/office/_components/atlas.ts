import data from "./office-atlas.json";
import { hashString } from "./office-model";

// The office's pixel art: one PNG atlas compiled from the .px sprites in
// office-art/ (`pnpm office:art`), and the table that says where each
// frame sits in it. A sprite is placed by the tile its footprint starts
// on; its origin says how far the picture rises above that tile.

type SpriteInfo = {
  // Pixel offset of the footprint's top-left tile corner inside the picture.
  o: number[];
  f: string[];
  fps?: number;
  l?: (string | number)[][];
};

const FRAMES: Record<string, number[]> = data.frames;
const SPRITES: Record<string, SpriteInfo> = data.sprites;

export const ATLAS_URL = "/office/atlas.png";

let image: HTMLImageElement | null = null;
let loading: Promise<HTMLImageElement> | null = null;

export function loadAtlas(): Promise<HTMLImageElement> {
  loading ??= new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      image = img;
      resolve(img);
    };
    img.onerror = () => {
      loading = null;
      reject(new Error("The office art did not load."));
    };
    img.src = ATLAS_URL;
  });
  return loading;
}

export function atlasImage(): HTMLImageElement | null {
  return image;
}

// Where a frame sits in the atlas, for code that repaints it.
export function frameBox(key: string): { x: number; y: number } | null {
  const [x, y] = FRAMES[key] ?? [];
  return x === undefined || y === undefined ? null : { x, y };
}

export type SpriteOptions = {
  frame?: string;
  variant?: string;
  // Mirror left to right (a side view facing the other way).
  flip?: boolean;
  // The switched-off picture of something that glows.
  off?: boolean;
};

function frameKey(name: string, o: SpriteOptions): string {
  const info = SPRITES[name];
  const frame = o.frame ?? info?.f[0] ?? "default";
  const base = `${o.variant ? `${name}@${o.variant}` : name}/${frame}`;
  return o.off && FRAMES[`${base}~off`] ? `${base}~off` : base;
}

// Draws a frame with its top-left at (x, y) in world pixels, snapped to
// whole device pixels on every edge so neighbouring tiles never gap.
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  s: number,
  key: string,
  x: number,
  y: number,
  flip = false,
) {
  const f = FRAMES[key];
  if (!image || !f) return;
  const [sx = 0, sy = 0, w = 0, h = 0] = f;
  const x0 = Math.round(x * s);
  const y0 = Math.round(y * s);
  const dw = Math.round((x + w) * s) - x0;
  const dh = Math.round((y + h) * s) - y0;
  if (!flip) {
    ctx.drawImage(image, sx, sy, w, h, x0, y0, dw, dh);
    return;
  }
  ctx.save();
  ctx.translate(x0 + dw, y0);
  ctx.scale(-1, 1);
  ctx.drawImage(image, sx, sy, w, h, 0, 0, dw, dh);
  ctx.restore();
}

// Draws a sprite standing on the tile whose top-left is (x, y) in world
// pixels.
export function drawSprite(
  ctx: CanvasRenderingContext2D,
  s: number,
  name: string,
  x: number,
  y: number,
  o: SpriteOptions = {},
) {
  const info = SPRITES[name];
  if (!info) return;
  drawFrame(
    ctx,
    s,
    frameKey(name, o),
    x - (info.o[0] ?? 0),
    y - (info.o[1] ?? 0),
    o.flip,
  );
}

// Floors and wall faces carry a few frames for variety: the quiet frame 0
// on about seven tiles in ten, the others scattered by position.
export function varietyFrame(name: string, cx: number, cy: number): string {
  const frames = SPRITES[name]?.f ?? [];
  if (frames.length <= 1) return frames[0] ?? "0";
  const h = hashString(`${name}:${cx},${cy}`);
  if (h % 10 < 7) return frames[0] ?? "0";
  return frames[1 + ((h >>> 8) % (frames.length - 1))] ?? "0";
}

// The frame of a named animation at time t: `walk-down` plays
// walk-down-0, walk-down-1, ... at the sprite's own speed.
export function animFrame(name: string, anim: string, t: number): string {
  const info = SPRITES[name];
  const count =
    info?.f.filter((f) => f.startsWith(`${anim}-`) && /-\d+$/.test(f)).length ??
    0;
  if (!count) return `${anim}-0`;
  const fps = info?.fps ?? 4;
  return `${anim}-${Math.floor((t / 1000) * fps) % count}`;
}

export type SpriteLight = {
  x: number;
  y: number;
  radius: number;
  color: string;
  intensity: number;
};

// Where a sprite's lamps and screens glow, in pixels from the top-left of
// the tile it stands on.
export function spriteLights(name: string): SpriteLight[] {
  const info = SPRITES[name];
  if (!info?.l) return [];
  return info.l.map(([x, y, radius, color, intensity]) => ({
    x: Number(x) - (info.o[0] ?? 0),
    y: Number(y) - (info.o[1] ?? 0),
    radius: Number(radius),
    color: String(color),
    intensity: Number(intensity),
  }));
}

// One of a list, chosen by a stable key: the same desk is always walnut.
export function pick<T>(list: readonly T[], key: string): T | undefined {
  return list[hashString(key) % list.length];
}
