import type { BotStatus } from "./office-model";
import type { Dir, SpotPose } from "./world-layout";

// Shared pieces for the characters drawn in code (your agents' owls and
// round creatures): rectangles on a 12x18 grid with a dark outline pass
// first, the colour helpers, and what a hand holds on a break.

export type Pose = SpotPose | "walk" | "idle";
export type Rect = [number, number, number, number, string];

const OUTLINE = "#1d1626";
export function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, v + amt));
  return `#${[c(n >> 16), c((n >> 8) & 255), c(n & 255)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export function mix(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (shift: number) =>
    Math.round(((pa >> shift) & 255) * (1 - t) + ((pb >> shift) & 255) * t);
  return `#${[ch(16), ch(8), ch(0)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export function mirror(rects: Rect[]): Rect[] {
  return rects.map(([x, y, w, h, c]) => [12 - x - w, y, w, h, c]);
}

export function drawRects(
  ctx: CanvasRenderingContext2D,
  s: number,
  ox: number,
  oy: number,
  rects: Rect[],
  outline = true,
) {
  const px = (x: number) => Math.round((ox + x) * s);
  const py = (y: number) => Math.round((oy + y) * s);
  if (outline) {
    ctx.fillStyle = OUTLINE;
    for (const [x, y, w, h] of rects) {
      ctx.fillRect(
        px(x - 1),
        py(y - 1),
        px(x + w + 1) - px(x - 1),
        py(y + h + 1) - py(y - 1),
      );
    }
  }
  for (const [x, y, w, h, c] of rects) {
    ctx.fillStyle = c;
    ctx.fillRect(px(x), py(y), px(x + w) - px(x), py(y + h) - py(y));
  }
}

// The soft shadow under anyone standing at (fx, fy).
export function groundShadow(
  ctx: CanvasRenderingContext2D,
  s: number,
  fx: number,
  fy: number,
) {
  ctx.fillStyle = "rgba(20,12,30,.28)";
  ctx.fillRect(
    Math.round((fx - 5) * s),
    Math.round((fy - 1) * s),
    Math.round(10 * s),
    Math.round(2 * s),
  );
}

// The chair or couch back drawn over whoever sits facing away.
export function chairBack(back: string): Rect[] {
  return [
    [1, 11, 10, 5, back],
    [1, 11, 10, 1, shade(back, 35)],
    [2, 16, 1, 1, shade(back, -30)],
    [9, 16, 1, 1, shade(back, -30)],
  ];
}

// What a hand holds on a break, drawn on the left (mirror it for someone
// facing right): a cigarette at the dumpster, a racket on the court.
export function handProps(
  pose: Pose,
  t: number,
  sleeve: string,
  hand: string,
): Rect[] {
  if (pose === "smoke") {
    const drag = Math.floor(t / 1400) % 3 === 0;
    return drag
      ? [
          [0, 9, 2, 1, sleeve],
          [-1, 7, 1, 2, hand],
          [-1, 6, 1, 1, "#f4f1ea"],
          [-1, 5, 1, 1, "#ff8a3d"],
        ]
      : [
          [0, 9, 1, 4, sleeve],
          [0, 13, 1, 1, hand],
          [-1, 13, 1, 1, "#f4f1ea"],
          [-2, 13, 1, 1, "#ff8a3d"],
        ];
  }
  if (pose === "tennis") {
    const up = Math.floor(t / 380) % 2 === 0;
    return up
      ? [
          [-1, 6, 1, 5, "#c2a06a"],
          [-3, 1, 4, 5, "#f7f4ee"],
          [-2, 2, 2, 3, "#9ad06a"],
        ]
      : [
          [-2, 11, 4, 1, "#c2a06a"],
          [-5, 9, 4, 5, "#f7f4ee"],
          [-4, 10, 2, 3, "#9ad06a"],
        ];
  }
  return [];
}

export type AvatarState = {
  dir: Dir;
  frame: number;
  pose: Pose;
  status: BotStatus | "player";
  t: number;
  back?: string;
};

// A robot vacuum that patrols the corridors. Purely decorative.
export function drawRoomba(
  ctx: CanvasRenderingContext2D,
  s: number,
  x: number,
  y: number,
  t: number,
) {
  const rects: Rect[] = [
    [-5, -5, 10, 1, "#3a3a4a"],
    [-6, -4, 12, 7, "#3a3a4a"],
    [-5, 3, 10, 1, "#3a3a4a"],
    [-5, -4, 10, 1, "#5a5a70"],
    [-1, -2, 2, 2, Math.floor(t / 500) % 2 ? "#5ee0a0" : "#2a7a55"],
  ];
  ctx.fillStyle = "rgba(20,12,30,.22)";
  ctx.fillRect(
    Math.round((x - 6) * s),
    Math.round((y + 3) * s),
    Math.round(12 * s),
    Math.round(2 * s),
  );
  drawRects(ctx, s, x, y, rects, false);
}

export function drawLive(ctx: CanvasRenderingContext2D, t: number) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.globalAlpha = 0.5 + 0.5 * Math.abs(Math.sin(t / 600));
  ctx.fillStyle = "#ff6d6d";
  ctx.beginPath();
  ctx.arc(5, 5, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}
