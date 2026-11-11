import { hashString, type BotStatus } from "./office-model";
import type { Dir, SpotPose } from "./world-layout";

// 16-bit top-down avatars, drawn as rectangles on a 12x18 grid with a dark
// outline pass first (the "SNES sprite" look). Each bot's look is seeded
// from its name, so it is the same on every load and every device.

export type AvatarSpec = {
  skin: string;
  hair: string;
  style: "short" | "bob" | "long" | "spiky" | "buzz" | "bun";
  shirt: string;
  pants: string;
  shoes: string;
  eye: string;
  glasses: boolean;
  headset: boolean;
  cap: string | null;
};

export type Pose = SpotPose | "walk" | "idle";
export type Rect = [number, number, number, number, string];

const OUTLINE = "#1d1626";
const SKINS = [
  "#ffd7b5",
  "#f5c193",
  "#e0a370",
  "#c98652",
  "#a8693d",
  "#87502b",
  "#6a3c22",
  "#ffe1c9",
];
const HAIRS = [
  "#2a1f1c",
  "#4a2c1d",
  "#7a4325",
  "#d9a441",
  "#b5562f",
  "#e8e4dc",
  "#3a2f6b",
  "#1f3a5f",
  "#f2c14e",
];
const SHIRTS = [
  "#3b82f6",
  "#ef4444",
  "#22c55e",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#14b8a6",
  "#f97316",
  "#64748b",
  "#0ea5e9",
];
const PANTS = ["#2d3a5c", "#3f3f46", "#4b3a2a", "#1f2937", "#334155"];
const CAPS = ["#e11d48", "#2563eb", "#16a34a", "#f59e0b"];
const STYLES: AvatarSpec["style"][] = [
  "short",
  "bob",
  "long",
  "spiky",
  "buzz",
  "bun",
];

function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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

const specCache = new Map<string, AvatarSpec>();

export function avatarSpec(name: string): AvatarSpec {
  const hit = specCache.get(name);
  if (hit) return hit;
  const r = rng(hashString(name || "bot"));
  const pick = <T>(arr: readonly T[]): T =>
    arr[Math.floor(r() * arr.length)] ?? arr[0]!;
  const spec: AvatarSpec = {
    skin: pick(SKINS),
    hair: pick(HAIRS),
    style: pick(STYLES),
    shirt: pick(SHIRTS),
    pants: pick(PANTS),
    shoes: r() > 0.5 ? "#2b2118" : "#f4f1ea",
    eye: "#1d1626",
    glasses: r() > 0.7,
    headset: r() > 0.75,
    cap: r() > 0.82 ? pick(CAPS) : null,
  };
  specCache.set(name, spec);
  return spec;
}

export const PLAYER_SPEC: AvatarSpec = {
  skin: "#f5c193",
  hair: "#4a2c1d",
  style: "short",
  shirt: "#7c5cff",
  pants: "#2d3a5c",
  shoes: "#f4f1ea",
  eye: "#1d1626",
  glasses: false,
  headset: false,
  cap: "#ffd166",
};

function head(spec: AvatarSpec, dir: Dir, sleeping: boolean): Rect[] {
  const { hair, skin } = spec;
  const dark = shade(hair, -30);
  if (dir === "up") {
    const out: Rect[] = [
      [3, 0, 6, 1, hair],
      [2, 1, 8, 1, hair],
      [1, 2, 10, 7, hair],
      [3, 2, 3, 1, shade(hair, 30)],
    ];
    if (spec.style === "long") out.push([2, 9, 8, 2, dark]);
    if (spec.style === "bun") out.push([4, 0, 4, 2, dark]);
    if (spec.cap) out.push([2, 1, 8, 3, spec.cap]);
    return out;
  }
  if (dir === "left" || dir === "right") {
    const out: Rect[] = [
      [3, 0, 6, 1, hair],
      [2, 1, 8, 1, hair],
      [2, 2, 9, 2, hair],
      [2, 4, 5, 5, skin],
      [1, 6, 1, 1, skin],
      [7, 4, 4, 5, hair],
      [3, 6, 1, 2, spec.eye],
      [3, 8, 2, 1, shade(skin, -25)],
    ];
    if (spec.style === "long" || spec.style === "bob")
      out.push([8, 9, 3, 2, dark]);
    if (spec.style === "bun") out.push([8, 0, 3, 2, dark]);
    if (spec.style === "spiky")
      out.push([4, 0, 1, 1, OUTLINE], [7, 0, 1, 1, OUTLINE]);
    if (spec.cap)
      out.push([2, 1, 9, 3, spec.cap], [0, 4, 4, 1, shade(spec.cap, -40)]);
    if (spec.glasses) out.push([2, 6, 3, 1, "#2b2b3a"]);
    if (spec.headset) out.push([7, 5, 2, 3, "#2b2b3a"]);
    return dir === "right" ? mirror(out) : out;
  }
  const out: Rect[] = [
    [3, 0, 6, 1, hair],
    [2, 1, 8, 1, hair],
    [1, 2, 10, 2, hair],
    [2, 4, 8, 5, skin],
    [1, 4, 1, 3, hair],
    [10, 4, 1, 3, hair],
    [3, 2, 3, 1, shade(hair, 30)],
  ];
  if (spec.style === "short") out.push([2, 4, 2, 1, hair], [8, 4, 2, 1, hair]);
  if (spec.style === "bob")
    out.push([2, 4, 8, 1, hair], [1, 4, 1, 5, hair], [10, 4, 1, 5, hair]);
  if (spec.style === "long")
    out.push([2, 4, 3, 1, hair], [1, 4, 1, 7, dark], [10, 4, 1, 7, dark]);
  if (spec.style === "spiky")
    out.push(
      [2, 0, 1, 1, hair],
      [5, 0, 2, 1, OUTLINE],
      [9, 0, 1, 1, hair],
      [2, 4, 8, 1, hair],
    );
  if (spec.style === "buzz") out.push([2, 3, 8, 1, shade(skin, -10)]);
  if (spec.style === "bun") out.push([4, 0, 4, 1, dark]);
  if (spec.cap)
    out.push(
      [2, 1, 8, 3, spec.cap],
      [1, 4, 10, 1, shade(spec.cap, -40)],
      [5, 2, 2, 1, "#ffffff"],
    );
  if (sleeping) {
    out.push([3, 7, 2, 1, shade(skin, -45)], [7, 7, 2, 1, shade(skin, -45)]);
  } else {
    out.push(
      [3, 6, 1, 2, spec.eye],
      [8, 6, 1, 2, spec.eye],
      [3, 6, 1, 1, "#ffffff"],
      [8, 6, 1, 1, "#ffffff"],
    );
    out.push(
      [2, 8, 1, 1, "#f08a8a"],
      [9, 8, 1, 1, "#f08a8a"],
      [5, 8, 2, 1, shade(skin, -35)],
    );
    if (spec.glasses)
      out.push(
        [2, 6, 3, 1, "#2b2b3a"],
        [7, 6, 3, 1, "#2b2b3a"],
        [5, 6, 2, 1, "#2b2b3a"],
      );
  }
  if (spec.headset)
    out.push(
      [0, 5, 1, 3, "#2b2b3a"],
      [11, 5, 1, 3, "#2b2b3a"],
      [10, 8, 2, 1, "#2b2b3a"],
    );
  return out;
}

export function mirror(rects: Rect[]): Rect[] {
  return rects.map(([x, y, w, h, c]) => [12 - x - w, y, w, h, c]);
}

function body(spec: AvatarSpec, dir: Dir, frame: number): Rect[] {
  const { shirt, skin, pants, shoes } = spec;
  const sleeve = shade(shirt, -25);
  if (dir === "left" || dir === "right") {
    const swing = frame === 1 ? -1 : frame === 2 ? 1 : 0;
    const out: Rect[] = [
      [3, 9, 6, 4, shirt],
      [3, 12, 6, 1, shade(shirt, -20)],
      [5 + swing, 9, 2, 3, sleeve],
      [5 + swing, 12, 2, 1, skin],
      [3, 13, 6, 2, pants],
    ];
    if (frame === 0) out.push([4, 15, 4, 2, pants], [3, 17, 5, 1, shoes]);
    else if (frame === 1)
      out.push(
        [3, 15, 2, 2, pants],
        [7, 15, 2, 2, pants],
        [2, 17, 3, 1, shoes],
        [7, 17, 3, 1, shoes],
      );
    else out.push([4, 15, 3, 2, pants], [3, 17, 4, 1, shoes]);
    return dir === "right" ? mirror(out) : out;
  }
  const leftUp = frame === 1;
  const rightUp = frame === 2;
  const out: Rect[] = [
    [2, 9, 8, 4, shirt],
    [2, 12, 8, 1, shade(shirt, -20)],
    [1, 9, 1, leftUp ? 2 : 3, sleeve],
    [10, 9, 1, rightUp ? 2 : 3, sleeve],
    [1, leftUp ? 11 : 12, 1, 1, skin],
    [10, rightUp ? 11 : 12, 1, 1, skin],
    [3, 13, 6, 2, pants],
    [3, 15, 2, leftUp ? 1 : 2, pants],
    [7, 15, 2, rightUp ? 1 : 2, pants],
    [3, leftUp ? 16 : 17, 2, 1, shoes],
    [7, rightUp ? 16 : 17, 2, 1, shoes],
  ];
  if (dir === "down") out.push([5, 9, 2, 1, shade(shirt, 35)]);
  return out;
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

// Draws a whole avatar with its feet at (fx, fy) in world pixels.
export function drawAvatar(
  ctx: CanvasRenderingContext2D,
  s: number,
  spec: AvatarSpec,
  fx: number,
  fy: number,
  st: AvatarState,
) {
  const ox = fx - 6;
  const oy = fy - 17;
  if (st.pose === "sleep") {
    drawSleeper(ctx, s, spec, fx, fy, st.t);
    return;
  }
  groundShadow(ctx, s, fx, fy);
  if (st.pose === "sit" && st.dir === "up") {
    const typing = st.status === "working";
    const tick = Math.floor(st.t / 140) % 2;
    const rects: Rect[] = [
      ...head(spec, "up", false),
      [2, 9, 8, 4, spec.shirt],
    ];
    if (st.status === "waiting") {
      rects.push(
        [1, 9, 1, 2, shade(spec.shirt, -25)],
        [10, 3, 1, 7, shade(spec.shirt, -25)],
        [10, 1, 2, 2, spec.skin],
      );
    } else if (st.status === "blocked") {
      rects.push(
        [0, 3, 2, 6, shade(spec.shirt, -25)],
        [10, 3, 2, 6, shade(spec.shirt, -25)],
        [0, 2, 2, 1, spec.skin],
        [10, 2, 2, 1, spec.skin],
      );
    } else {
      const lh = typing ? 7 + tick : 8;
      const rh = typing ? 8 - tick : 8;
      rects.push(
        [1, lh, 1, 11 - lh, shade(spec.shirt, -25)],
        [10, rh, 1, 11 - rh, shade(spec.shirt, -25)],
        [1, lh - 1, 1, 1, spec.skin],
        [10, rh - 1, 1, 1, spec.skin],
      );
    }
    drawRects(ctx, s, ox, oy + 1, rects);
    drawRects(ctx, s, ox, oy + 1, chairBack(st.back ?? "#4a3f63"));
    return;
  }
  if (st.pose === "sit") {
    const rects: Rect[] = [
      ...body(spec, "down", 0).filter(([, y]) => y < 15),
      [3, 15, 2, 1, spec.pants],
      [7, 15, 2, 1, spec.pants],
      [3, 16, 2, 1, spec.shoes],
      [7, 16, 2, 1, spec.shoes],
      ...head(spec, "down", false),
    ];
    drawRects(ctx, s, ox, oy, rects);
    return;
  }
  const dir = st.dir;
  const frame = st.pose === "walk" ? st.frame : 0;
  const bob = st.pose === "walk" && frame !== 0 ? -1 : 0;
  const rects = [...body(spec, dir, frame), ...head(spec, dir, false)];
  const props = handProps(st.pose, st.t, shade(spec.shirt, -25), spec.skin);
  rects.push(...(dir === "right" ? mirror(props) : props));
  drawRects(ctx, s, ox, oy + bob, rects);
}

function drawSleeper(
  ctx: CanvasRenderingContext2D,
  s: number,
  spec: AvatarSpec,
  fx: number,
  fy: number,
  t: number,
) {
  const breathe = Math.sin(t / 500) > 0 ? 0 : 1;
  drawRects(ctx, s, fx - 6, fy - 22, head(spec, "down", true));
  drawRects(
    ctx,
    s,
    fx - 7,
    fy - 12,
    [
      [0, 0, 14, 11 + breathe, spec.shirt],
      [0, 0, 14, 2, shade(spec.shirt, 40)],
      [2, 4, 10, 1, shade(spec.shirt, -20)],
    ],
    false,
  );
}

export function drawPortrait(
  ctx: CanvasRenderingContext2D,
  spec: AvatarSpec,
  t: number,
  sleeping: boolean,
  away: boolean,
) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  const s = ctx.canvas.width / 16;
  ctx.globalAlpha = away ? 0.45 : 1;
  if (sleeping) {
    drawRects(ctx, s, 2, 6, head(spec, "down", true));
  } else {
    const blink = Math.floor(t / 180) % 24 === 0;
    const rects = [...body(spec, "down", 0), ...head(spec, "down", blink)];
    drawRects(ctx, s, 2, 2 + (Math.floor(t / 600) % 2), rects);
  }
  ctx.globalAlpha = 1;
}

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
