import { createAvatarEngine } from "~/lib/live-avatar/engine";
import {
  backOfHead,
  clothesOf,
  cutFigure,
  cutHead,
  facingOf,
  standsAlone,
  type Clothes,
  type Rgb,
} from "~/lib/live-avatar/cutout";
import { REST_POSE, type AvatarPose } from "~/lib/live-avatar/pose";
import type { AvatarRig } from "~/lib/live-avatar/rig";
import type { OfficeBot } from "./office-model";

// The heads of the agents that look like a picture or one of the cast: cut
// out of their artwork once, in the few views and moods the map needs, and
// kept until the page is left. avatar-loader.tsx fills this; until a head is
// there the agent is drawn as one of the office's people.

export type HeadView =
  | "front"
  | "blink"
  | "talk"
  | "read"
  | "left"
  | "right"
  | "back";

export type AvatarHead = {
  frames: Record<HeadView, HTMLCanvasElement>;
  // Its size on the map, in world pixels, and where its chin is from the
  // left.
  w: number;
  h: number;
  chin: number;
  clothes: Clothes;
  // The picture shows its whole body: it goes about in that, with no legs
  // of the office's added.
  whole: boolean;
  // Which way its face points in the artwork, -1 to 1.
  facing: number;
};

type Look = NonNullable<OfficeBot["look"]>;
export const headKey = (look: Look) => `${look.color}\n${look.look}`;

const heads = new Map<string, AvatarHead>();
export const headOf = (look: OfficeBot["look"]): AvatarHead | null =>
  (look && heads.get(headKey(look))) ?? null;
export const keepHead = (look: Look, head: AvatarHead) =>
  void heads.set(headKey(look), head);

// The side a picture is worked on at.
export const CUT_SIDE = 192;
// A face this tall, brow to chin, whatever it wears on top.
const FACE_TALL = 13;
const MOST_WIDE = 23;
const MOST_TALL = 21;
// The same for one that goes about in its own body.
const WHOLE = { face: 17, wide: 26, tall: 34 };
// Pixels kept for each world pixel.
const DENSITY = 8;

const POSES: Record<Exclude<HeadView, "back">, Partial<AvatarPose>> = {
  front: { smile: 0.2 },
  blink: { smile: 0.2, blink: [1, 1] },
  talk: { open: 0.9, brow: 0.8 },
  read: { gazeY: 0.6, turnY: 0.5, brow: -0.4 },
  left: { gazeX: -1, turnX: -1 },
  right: { gazeX: 1, turnX: 1 },
};

type Box = { x0: number; y0: number; x1: number; y1: number };

function sheet(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas");
  context.imageSmoothingQuality = "high";
  return { canvas, context };
}

function finish(
  drawn: Record<HeadView, CanvasImageSource>,
  box: Box,
  face: { cx: number; tall: number },
  clothes: Clothes,
  { whole, facing }: { whole: boolean; facing: number },
): AvatarHead {
  const wide = box.x1 - box.x0;
  const tall = box.y1 - box.y0;
  const scale = Math.min(
    (whole ? WHOLE.face : FACE_TALL) / face.tall,
    (whole ? WHOLE.wide : MOST_WIDE) / wide,
    (whole ? WHOLE.tall : MOST_TALL) / tall,
  );
  const w = wide * scale;
  const h = tall * scale;
  const shrink = (source: CanvasImageSource) => {
    const { canvas, context } = sheet(w * DENSITY, h * DENSITY);
    context.drawImage(
      source,
      box.x0,
      box.y0,
      wide,
      tall,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    return canvas;
  };
  return {
    frames: {
      front: shrink(drawn.front),
      blink: shrink(drawn.blink),
      talk: shrink(drawn.talk),
      read: shrink(drawn.read),
      left: shrink(drawn.left),
      right: shrink(drawn.right),
      back: shrink(drawn.back),
    },
    w,
    h,
    chin: (face.cx - box.x0) * scale,
    clothes,
    whole,
    facing,
  };
}

export function rgbOf(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

// The head of a painted character or an uploaded picture, moved by the same
// engine that brings it to life in the roster.
export function headFromPicture(
  pixels: Uint8ClampedArray,
  rig: AvatarRig,
  color: string,
): AvatarHead {
  const side = CUT_SIDE;
  const figure = rig.body === "legs" ? null : cutFigure(pixels, side, rig);
  const own =
    figure && (rig.body === "own" || standsAlone(figure, side)) ? figure : null;
  const cut = own ?? cutHead(pixels, side, rig);
  const engine = createAvatarEngine(cut.pixels, side, rig);
  const put = (data: Uint8ClampedArray) => {
    const { canvas, context } = sheet(side, side);
    const image = context.createImageData(side, side);
    image.data.set(data);
    context.putImageData(image, 0, 0);
    return canvas;
  };
  const view = (pose: Partial<AvatarPose>) => {
    const out = new Uint8ClampedArray(side * side * 4);
    engine.render(
      { ...REST_POSE, sways: rig.sways.map(() => 0), ...pose },
      out,
    );
    return put(out);
  };
  const shirt = rgbOf(color);
  return finish(
    {
      front: view(POSES.front),
      blink: view(POSES.blink),
      talk: view(POSES.talk),
      read: view(POSES.read),
      left: view(POSES.left),
      right: view(POSES.right),
      back: put(backOfHead(cut, side, rig)),
    },
    cut.box,
    {
      cx: rig.head.cx * side,
      tall: (cut.chin - rig.head.cy + rig.head.ry) * side,
    },
    clothesOf(pixels, side, rig) ?? {
      skin: [245, 212, 180],
      shirt,
      trousers: [shirt[0] * 0.5, shirt[1] * 0.5, shirt[2] * 0.5],
    },
    { whole: own !== null, facing: facingOf(rig) },
  );
}

// How each view of the cast's drawn heads differs from the one at rest: the
// classes are the ones globals.css animates on the page.
const FACE_REST = `
svg>ellipse{display:none}
.face-lid{transform-box:fill-box;transform:translateY(var(--lid-rest,-100%))}
.face-grin{opacity:0}
.face-cheek{opacity:.6}
`;
const turned = (x: number) => `
.face-look{transform:translate(${x * 7}px,0)}
.face-gaze{transform:translate(${x * 2.4}px,0)}
.face-back{transform:translate(${x * -2.5}px,0)}
`;
const FACE_VIEWS: Record<HeadView, string> = {
  front: "",
  blink: ".face-lid{transform:none}",
  talk: ".face-grin{opacity:1}.face-smile{opacity:0}",
  read: ".face-look{transform:translateY(2px)}.face-gaze{transform:translateY(2px)}",
  left: turned(-1),
  right: turned(1),
  // No face, and none of its markings: only the head, its ears and its hat.
  back: ".face-look{display:none}.face-head>g[clip-path]>:not(:nth-last-child(-n+3)){display:none}",
};

async function drawSvg(svg: string): Promise<HTMLCanvasElement> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const { canvas, context } = sheet(CUT_SIDE, CUT_SIDE);
  context.drawImage(image, 0, 0, CUT_SIDE, CUT_SIDE);
  return canvas;
}

function boxOf(canvas: HTMLCanvasElement): Box {
  const side = canvas.width;
  const data = canvas.getContext("2d")?.getImageData(0, 0, side, side).data;
  const box = { x0: side, y0: side, x1: 0, y1: 0 };
  if (!data) return { x0: 0, y0: 0, x1: side, y1: side };
  for (let i = 3; i < data.length; i += 4) {
    if (data[i]! < 96) continue;
    const x = ((i - 3) / 4) % side;
    const y = ((i - 3) / 4 - x) / side;
    box.x0 = Math.min(box.x0, x);
    box.x1 = Math.max(box.x1, x + 1);
    box.y0 = Math.min(box.y0, y);
    box.y1 = Math.max(box.y1, y + 1);
  }
  return box;
}

const dressed = (skin: Rgb, color: string): Clothes => {
  const shirt = rgbOf(color);
  return {
    skin,
    shirt,
    trousers: [shirt[0] * 0.5, shirt[1] * 0.5, shirt[2] * 0.5],
  };
};

// The head of one of the cast, from the drawing the page itself shows.
export async function headFromFace(
  drawing: SVGSVGElement,
  skin: string,
  color: string,
): Promise<AvatarHead> {
  const copy = new XMLSerializer().serializeToString(drawing);
  const start = copy.indexOf(">") + 1;
  const draw = (view: HeadView) =>
    drawSvg(
      `${copy.slice(0, start)}<style>${FACE_REST}${FACE_VIEWS[view]}</style>${copy.slice(start)}`,
    );
  const [front, blink, talk, read, left, right, back] = await Promise.all([
    draw("front"),
    draw("blink"),
    draw("talk"),
    draw("read"),
    draw("left"),
    draw("right"),
    draw("back"),
  ]);
  return finish(
    { front, blink, talk, read, left, right, back },
    boxOf(front),
    { cx: CUT_SIDE / 2, tall: CUT_SIDE * 0.72 },
    dressed(rgbOf(skin), color),
    { whole: false, facing: 0 },
  );
}
