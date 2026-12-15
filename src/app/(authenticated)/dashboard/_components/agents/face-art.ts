import type { ReactNode } from "react";

// Turns a colour into a glossy fill: a gradient the face defines once.
export type Paint = (hex: string) => string;

export interface FaceEyes {
  y: number;
  // Half the distance between the two eyes.
  gap: number;
  r: number;
  // Null for bead and screen eyes, which are one colour.
  iris: string | null;
  // The eyeball's colour when it is not white.
  white?: string;
  pupil?: "round" | "slit" | "none";
  // Degrees the left eye leans; the right one mirrors it.
  tilt?: number;
  lash?: boolean;
  // How much of the eye the upper lid covers at rest, 0 to 1.
  sleepy?: number;
  // The eyelid's colour when the eye sits on a marking, not on the skin.
  lid?: string;
}

export interface FaceMouth {
  y: number;
  // Half the mouth's width.
  w: number;
  ink: string;
  shape?: "smile" | "cat";
  tongue?: string;
  teeth?: boolean;
}

// One character of the cast, drawn in a 100 by 100 box. The art functions
// return the parts only this character has; the eyes, brows, cheeks and
// mouth are drawn (and animated) the same way for everyone.
export interface FaceArt {
  skin: string;
  // The head's outline, as path data.
  head: string;
  eyes: FaceEyes;
  mouth: FaceMouth;
  // Blush: its colour, how far from the middle, and how far down.
  cheek?: { color: string; x: number; y: number };
  brow?: string;
  // Behind the head: ears, horns, a mane.
  back?: (paint: Paint) => ReactNode;
  // On the head and clipped to it: patches, a muzzle, stripes.
  marks?: (paint: Paint) => ReactNode;
  // On the face, moving with the gaze: a nose, whiskers, teeth.
  features?: (paint: Paint) => ReactNode;
  // In front of everything: floppy ears, a horn, a flower.
  front?: (paint: Paint) => ReactNode;
}
