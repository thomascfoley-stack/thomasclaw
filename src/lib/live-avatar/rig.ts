import { z } from "zod";

export const MAX_SWAYS = 6;

const unit = z.number().min(0).max(1);
const radius = z.number().min(0.005).max(0.6);

// An oval on the picture, in fractions of its side: 0,0 is the top left
// corner and 1,1 the bottom right.
export const ovalSchema = z.object({
  cx: unit,
  cy: unit,
  rx: radius,
  ry: radius,
});

// A part that sways (hair, an ear, a tail): where it is, and the point it
// hangs from, which stays still.
export const swaySchema = ovalSchema.extend({
  label: z.string().trim().min(1).max(24),
  ax: unit,
  ay: unit,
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

function fitOval(oval: Oval): Oval {
  return {
    cx: clamp(oval.cx, 0, 1),
    cy: clamp(oval.cy, 0, 1),
    rx: clamp(oval.rx, 0.005, 0.6),
    ry: clamp(oval.ry, 0.005, 0.6),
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
    })),
    energy: clamp(rig.energy, 0.3, 1.8),
  };
}
