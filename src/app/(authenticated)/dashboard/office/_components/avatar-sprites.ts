import { animFrame, atlasImage, frameBox } from "./atlas";
import type { AvatarHead, HeadView } from "./avatar-heads";
import type { Rgb } from "~/lib/live-avatar/cutout";
import {
  drawRects,
  groundShadow,
  handProps,
  mirror,
  type AvatarState,
} from "./sprites";

// An agent that looks like a picture: its own head on the office's shared
// body (the one staff-sprites.ts draws whole), in clothes of the colours it
// wears in the picture. It walks, sits, types and sleeps as the people do.

const BODY = "staff";
// From the top of the body's own head down to its shoulders, in every frame.
const HEAD_ROWS = 11;
const BODY_W = 16;
const BODY_H = 32;
const FEET = 29;
// How far the chin sinks into the collar.
const TUCK = 1.5;
export const avatarHeadroom = (head: AvatarHead) =>
  head.whole ? head.h + 2 : head.h + FEET - HEAD_ROWS - 3;

// The body's own colours, by what they dress (office-art/src/palette.json).
const INK = "28,23,39";
const ROLES: Record<string, [keyof AvatarHead["clothes"], number]> = {
  "92,144,186": ["shirt", 1],
  "60,103,138": ["shirt", 0.74],
  "58,64,98": ["trousers", 1],
  "38,43,69": ["trousers", 0.74],
  "245,212,180": ["skin", 1],
  "217,164,132": ["skin", 0.82],
};

type Body = { canvas: HTMLCanvasElement; shoulders: number };
const bodies = new WeakMap<AvatarHead, Map<string, Body>>();

// Colours as deep as the ink outline would swallow the folds and the arms.
function lit(c: Rgb): Rgb {
  const high = Math.max(...c, 1);
  const lift = high < 78 ? 78 / high : 1;
  return [c[0] * lift, c[1] * lift, c[2] * lift];
}

function bodyOf(head: AvatarHead, frame: string): Body | null {
  const made = bodies.get(head) ?? new Map<string, Body>();
  bodies.set(head, made);
  const hit = made.get(frame);
  if (hit) return hit;
  const image = atlasImage();
  const at = frameBox(`${BODY}/${frame}`);
  if (!image || !at) return null;
  const canvas = document.createElement("canvas");
  canvas.width = BODY_W;
  canvas.height = BODY_H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(image, at.x, at.y, BODY_W, BODY_H, 0, 0, BODY_W, BODY_H);
  const art = ctx.getImageData(0, 0, BODY_W, BODY_H);
  const { data } = art;
  let top = 0;
  while (
    top < BODY_H - 1 &&
    !data.subarray(top * BODY_W * 4, (top + 1) * BODY_W * 4).some(Boolean)
  ) {
    top += 1;
  }
  const shoulders = top + HEAD_ROWS;
  for (let i = 0; i < data.length; i += 4) {
    if (i / 4 < (shoulders - 1) * BODY_W) {
      data[i + 3] = 0;
      continue;
    }
    const key = `${data[i]},${data[i + 1]},${data[i + 2]}`;
    const role = key === INK ? undefined : ROLES[key];
    if (!role) continue;
    const color = lit(head.clothes[role[0]]);
    for (let k = 0; k < 3; k += 1) data[i + k] = color[k]! * role[1];
  }
  ctx.putImageData(art, 0, 0);
  const body = { canvas, shoulders };
  made.set(frame, body);
  return body;
}

// Draws a kept picture with its top left at (x, y) in world pixels.
function place(
  ctx: CanvasRenderingContext2D,
  s: number,
  image: HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number,
  flip = false,
) {
  const x0 = Math.round(x * s);
  const y0 = Math.round(y * s);
  const dw = Math.round((x + w) * s) - x0;
  const dh = Math.round((y + h) * s) - y0;
  if (!flip) {
    ctx.drawImage(image, x0, y0, dw, dh);
    return;
  }
  ctx.save();
  ctx.translate(x0 + dw, y0);
  ctx.scale(-1, 1);
  ctx.drawImage(image, 0, 0, dw, dh);
  ctx.restore();
}

// From this far off the middle a face is seen from the side: walking the
// other way it is mirrored instead of turned.
const SIDEWAYS = 0.15;

function placeHead(
  ctx: CanvasRenderingContext2D,
  s: number,
  head: AvatarHead,
  view: HeadView,
  fx: number,
  chinY: number,
) {
  const side = view === "left" || view === "right";
  const aside = Math.abs(head.facing) > SIDEWAYS;
  const flip = side && aside && head.facing < 0 !== (view === "left");
  // Turned from the front, a head is a little narrower.
  const w = side && !aside ? head.w * 0.9 : head.w;
  const frame: HeadView = side && aside ? "front" : view;
  const off = (head.chin * w) / head.w;
  const smooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  place(
    ctx,
    s,
    head.frames[frame],
    fx - (flip ? w - off : off),
    chinY - head.h,
    w,
    head.h,
    flip,
  );
  ctx.imageSmoothingEnabled = smooth;
}

// One that goes about in its own body: it waddles from foot to foot as it
// walks, bounces as it types and breathes as it stands.
function placeWhole(
  ctx: CanvasRenderingContext2D,
  s: number,
  head: AvatarHead,
  view: HeadView,
  fx: number,
  fy: number,
  st: AvatarState,
) {
  const step = (st.t / 1000) * Math.PI * 2;
  const walks = st.pose === "walk";
  const types = st.pose === "sit" && st.status === "working";
  const hop = walks
    ? Math.abs(Math.sin(step * 1.6)) * 2
    : types
      ? Math.abs(Math.sin(step * 1.2)) * 0.8
      : 0;
  const tilt = walks ? Math.sin(step * 1.6) * 0.09 : 0;
  const breath = walks ? 0 : Math.sin(step * 0.3) * 0.012;
  ctx.save();
  ctx.translate(Math.round(fx * s), Math.round((fy - hop) * s));
  ctx.rotate(tilt);
  ctx.scale(1 - breath, 1 + breath);
  placeHead(ctx, s, head, view, 0, 0);
  ctx.restore();
}

const hex = (c: Rgb) =>
  `#${c.map((v) => Math.round(Math.min(255, v)).toString(16).padStart(2, "0")).join("")}`;

// The colours it waves and holds things with.
export const avatarLimb = (head: AvatarHead) => ({
  sleeve: hex(lit(head.clothes.shirt)),
  hand: hex(head.clothes.skin),
});

// Which way its face is. At a desk the body faces the screen: the head does
// too while it works, with a look over the shoulder now and then, and turns
// to you when it needs you or has nothing to do.
export function headView(st: AvatarState): HeadView {
  const shut = Math.floor(st.t / 180) % 24 === 23;
  if (st.pose === "sleep") return "blink";
  if (st.pose === "sit" && st.dir === "up") {
    const glance = Math.floor(st.t / 1000) % 9 >= 7;
    if (st.status === "working" && !glance) return "back";
    if (st.status === "waiting" || st.status === "blocked") {
      return Math.floor(st.t / 500) % 4 === 3 ? "front" : "talk";
    }
    return shut ? "blink" : "front";
  }
  if (st.pose !== "sit") {
    if (st.dir === "up") return "back";
    if (st.dir !== "down") return st.dir;
  }
  return shut ? "blink" : "front";
}

// Draws the agent with its feet at (fx, fy) in world pixels.
export function drawAvatar(
  ctx: CanvasRenderingContext2D,
  s: number,
  head: AvatarHead,
  fx: number,
  fy: number,
  st: AvatarState,
) {
  const view = headView(st);
  if (st.pose === "sleep") {
    // On the pillow, the rest of it under the blanket.
    if (!head.whole) {
      placeHead(ctx, s, head, view, fx, fy - 9);
      return;
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(
      Math.round((fx - 14) * s),
      Math.round((fy - 60) * s),
      Math.round(28 * s),
      Math.round(50 * s),
    );
    ctx.clip();
    placeHead(ctx, s, head, view, fx, fy - 26 + head.h);
    ctx.restore();
    return;
  }
  if (head.whole) {
    const seated = st.pose === "sit";
    if (!seated) groundShadow(ctx, s, fx, fy);
    // In a chair it sits as high as the people do.
    placeWhole(ctx, s, head, view, fx, seated ? fy - 6 : fy, st);
    holdProps(ctx, s, head, fx, fy, st);
    return;
  }
  const facing = st.dir === "up" ? "up" : st.dir === "down" ? "down" : "side";
  const frame =
    st.pose === "walk"
      ? animFrame(BODY, `walk-${facing}`, st.t * 1.6)
      : st.pose === "sit"
        ? st.dir === "up"
          ? st.status === "working"
            ? animFrame(BODY, "sit-up", st.t * 1.5)
            : "sit-up-0"
          : animFrame(BODY, "sit-down", st.t / 3)
        : animFrame(BODY, `idle-${facing}`, st.t / 2);
  const body = bodyOf(head, frame);
  if (!body) return;
  const y = fy - FEET;
  place(
    ctx,
    s,
    body.canvas,
    fx - BODY_W / 2,
    y,
    BODY_W,
    BODY_H,
    st.pose !== "sit" && st.dir === "left",
  );
  placeHead(ctx, s, head, view, fx, y + body.shoulders + TUCK);
  holdProps(ctx, s, head, fx, fy, st);
}

// A cigarette at the dumpster, a racket on the court.
function holdProps(
  ctx: CanvasRenderingContext2D,
  s: number,
  head: AvatarHead,
  fx: number,
  fy: number,
  st: AvatarState,
) {
  const limb = avatarLimb(head);
  const props = handProps(st.pose, st.t, limb.sleeve, limb.hand);
  // Beside its own body, not over it.
  const out = head.whole ? Math.max(0, head.w / 2 - 8) : 0;
  const right = st.dir === "right";
  if (props.length) {
    drawRects(
      ctx,
      s,
      fx - 6 + (right ? out : -out),
      fy - 19,
      right ? mirror(props) : props,
    );
  }
}
