import { z } from "zod";
import { boxOf, type Outline } from "./outline";

export const MAX_SWAYS = 6;

const unit = z.number().min(0).max(1);
const radius = z.number().min(0.005).max(0.6);

const MAX_RINGS = 8;
// Numbers in a ring: two per point.
const MAX_RING = 400;
const ring = z
  .array(unit)
  .min(6)
  .max(MAX_RING)
  .refine((points) => points.length % 2 === 0);

// Where a part is on the picture, in fractions of its side: 0,0 is the top
// left corner and 1,1 the bottom right. An oval, unless the user has drawn
// its exact outline; then the oval is the box around that.
export const ovalSchema = z.object({
  cx: unit,
  cy: unit,
  rx: radius,
  ry: radius,
  outline: z.array(ring).min(1).max(MAX_RINGS).optional(),
  // Among parts that overlap, the higher one is in front.
  front: z.number().int().min(0).max(20).optional(),
});

// A part that sways (hair, an ear, a tail): where it is, and the point it
// hangs from, which stays still.
export const swaySchema = ovalSchema.extend({
  label: z.string().trim().min(1).max(24),
  ax: unit,
  ay: unit,
  // A hand or a whole arm. It waves from that point instead, and stays with
  // the body when the head turns.
  hand: z.boolean().optional(),
});

// Where the moving parts of an uploaded picture are. The avatar engine
// reads this to blink the eyes, turn the head, move the mouth and nose and
// sway the rest.
export const avatarRigSchema = z.object({
  head: ovalSchema,
  eyes: z.array(ovalSchema).max(2),
  mouth: ovalSchema.nullable(),
  nose: ovalSchema.nullable(),
  sways: z.array(swaySchema).max(MAX_SWAYS),
  // How lively the motion is; 1 is the default.
  energy: z.number().min(0.3).max(1.8),
  // Its shapes have been fitted to the picture once, so the ones that are
  // still ovals are meant to be.
  fitted: z.boolean().optional(),
  // How it gets about in the office: in the body its picture shows ("own"),
  // or with its head on the office's walking body ("legs"). Left out, the
  // picture decides (standsAlone).
  body: z.enum(["own", "legs"]).optional(),
});

export type Oval = z.infer<typeof ovalSchema>;
export type Sway = z.infer<typeof swaySchema>;
export type AvatarRig = z.infer<typeof avatarRigSchema>;

// A centred face with hair on top: where the editor starts when nothing
// could find the face.
export const DEFAULT_RIG: AvatarRig = {
  head: { cx: 0.5, cy: 0.52, rx: 0.3, ry: 0.36 },
  eyes: [
    { cx: 0.39, cy: 0.45, rx: 0.055, ry: 0.035 },
    { cx: 0.61, cy: 0.45, rx: 0.055, ry: 0.035 },
  ],
  mouth: { cx: 0.5, cy: 0.69, rx: 0.1, ry: 0.03 },
  nose: { cx: 0.5, cy: 0.57, rx: 0.045, ry: 0.04 },
  sways: [
    { label: "Hair", cx: 0.5, cy: 0.2, rx: 0.3, ry: 0.14, ax: 0.5, ay: 0.32 },
  ],
  energy: 1,
};

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, Number.isFinite(value) ? value : low));

// Four decimals: finer than a pixel of any picture kept.
const fitOutline = (outline: Outline): Outline =>
  outline
    .slice(0, MAX_RINGS)
    .map((points) =>
      points
        .slice(0, Math.min(MAX_RING, points.length - (points.length % 2)))
        .map((value) => Math.round(clamp(value, 0, 1) * 1e4) / 1e4),
    )
    .filter((points) => points.length >= 6);

function fitOval(oval: Oval): Oval {
  const outline = oval.outline ? fitOutline(oval.outline) : [];
  const drawn = outline.length > 0;
  const box = boxOf(outline);
  return {
    cx: clamp(drawn ? (box.x0 + box.x1) / 2 : oval.cx, 0, 1),
    cy: clamp(drawn ? (box.y0 + box.y1) / 2 : oval.cy, 0, 1),
    rx: clamp(drawn ? (box.x1 - box.x0) / 2 : oval.rx, 0.005, 0.6),
    ry: clamp(drawn ? (box.y1 - box.y0) / 2 : oval.ry, 0.005, 0.6),
    ...(drawn && { outline }),
    ...(oval.front !== undefined && {
      front: Math.round(clamp(oval.front, 0, 20)),
    }),
  };
}

// Brings a rig that came from a model or from dragging back inside the
// picture and the schema's limits.
export function fitRig(rig: AvatarRig): AvatarRig {
  return {
    head: fitOval(rig.head),
    eyes: rig.eyes.slice(0, 2).map(fitOval),
    mouth: rig.mouth ? fitOval(rig.mouth) : null,
    nose: rig.nose ? fitOval(rig.nose) : null,
    sways: rig.sways.slice(0, MAX_SWAYS).map((sway) => ({
      ...fitOval(sway),
      label: sway.label.trim().slice(0, 24) || "Part",
      ax: clamp(sway.ax, 0, 1),
      ay: clamp(sway.ay, 0, 1),
      ...(sway.hand && { hand: true }),
    })),
    energy: clamp(rig.energy, 0.3, 1.8),
    ...(rig.fitted && { fitted: true }),
    ...(rig.body && { body: rig.body }),
  };
}

export type CutPart = { kind: "sway"; index: number } | { kind: "nose" };

// The parts with an exact outline, which are cut out of the picture, from
// the back to the front: what sways, then the nose, then hands, unless the
// user brought one forward.
export function cutOrder(rig: AvatarRig): CutPart[] {
  const parts = rig.sways.map((sway, index) => ({
    part: { kind: "sway", index } as CutPart,
    at: sway as Oval,
    usual: sway.hand ? 2 : 0,
  }));
  if (rig.nose) parts.push({ part: { kind: "nose" }, at: rig.nose, usual: 1 });
  return parts
    .filter(({ at }) => at.outline)
    .sort((a, b) => (a.at.front ?? 0) - (b.at.front ?? 0) || a.usual - b.usual)
    .map(({ part }) => part);
}

// How readily each swaying part waves: fully for a raised hand, a little for
// one that hangs down, not at all for anything else.
export const wavesOf = (rig: AvatarRig) =>
  rig.sways.map((sway) => (sway.hand ? (sway.cy < sway.ay ? 1 : 0.35) : 0));
