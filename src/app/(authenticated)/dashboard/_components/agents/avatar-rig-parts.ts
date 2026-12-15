import {
  MAX_SWAYS,
  type AvatarRig,
  type Oval,
  type Sway,
} from "~/lib/live-avatar/rig";

// One of the things marked on an avatar's picture.
export type RigPart =
  | { kind: "head" }
  | { kind: "eye"; index: number }
  | { kind: "mouth" }
  | { kind: "nose" }
  | { kind: "sway"; index: number };

// What a drag changes: where the part is, how wide or tall it is, or (a
// swaying part only) where it is attached.
export type RigGrip = "move" | "rx" | "ry" | "anchor";

export const PART_COLOURS: Record<RigPart["kind"], string> = {
  head: "#ffffff",
  eye: "#4ade80",
  mouth: "#f472b6",
  nose: "#facc15",
  sway: "#38bdf8",
};

export const partKey = (part: RigPart) =>
  "index" in part ? `${part.kind}-${part.index}` : part.kind;

export const samePart = (a: RigPart | null, b: RigPart | null) =>
  a !== null && b !== null && partKey(a) === partKey(b);

export function listParts(rig: AvatarRig): { part: RigPart; label: string }[] {
  return [
    { part: { kind: "head" }, label: "Head" },
    ...rig.eyes.map((_, index) => ({
      part: { kind: "eye" as const, index },
      label:
        rig.eyes.length < 2 ? "Eye" : index === 0 ? "Left eye" : "Right eye",
    })),
    ...(rig.mouth
      ? [{ part: { kind: "mouth" as const }, label: "Mouth" }]
      : []),
    ...(rig.nose ? [{ part: { kind: "nose" as const }, label: "Nose" }] : []),
    ...rig.sways.map((sway, index) => ({
      part: { kind: "sway" as const, index },
      label: sway.label,
    })),
  ];
}

export function ovalOf(rig: AvatarRig, part: RigPart): Oval | Sway | null {
  if (part.kind === "head") return rig.head;
  if (part.kind === "eye") return rig.eyes[part.index] ?? null;
  if (part.kind === "mouth") return rig.mouth;
  if (part.kind === "nose") return rig.nose;
  return rig.sways[part.index] ?? null;
}

function withOval(rig: AvatarRig, part: RigPart, oval: Oval | Sway): AvatarRig {
  if (part.kind === "head") return { ...rig, head: oval };
  if (part.kind === "mouth") return { ...rig, mouth: oval };
  if (part.kind === "nose") return { ...rig, nose: oval };
  if (part.kind === "eye") {
    return {
      ...rig,
      eyes: rig.eyes.map((eye, index) => (index === part.index ? oval : eye)),
    };
  }
  return {
    ...rig,
    sways: rig.sways.map((sway, index) =>
      index === part.index ? { ...sway, ...oval } : sway,
    ),
  };
}

// The rig after one of a part's grips has been dragged by (dx, dy), both
// fractions of the picture. A swaying part takes its anchor along when it
// is moved.
export function dragPart(
  rig: AvatarRig,
  part: RigPart,
  grip: RigGrip,
  dx: number,
  dy: number,
): AvatarRig {
  const oval = ovalOf(rig, part);
  if (!oval) return rig;
  if (grip === "rx") return withOval(rig, part, { ...oval, rx: oval.rx + dx });
  if (grip === "ry") return withOval(rig, part, { ...oval, ry: oval.ry + dy });
  const anchored = "ax" in oval ? { ax: oval.ax + dx, ay: oval.ay + dy } : {};
  if (grip === "anchor") return withOval(rig, part, { ...oval, ...anchored });
  return withOval(rig, part, {
    ...oval,
    ...anchored,
    cx: oval.cx + dx,
    cy: oval.cy + dy,
  });
}

// Which kinds of part can still be added to a rig.
export function canAdd(rig: AvatarRig) {
  return {
    eye: rig.eyes.length < 2,
    mouth: !rig.mouth,
    nose: !rig.nose,
    sway: rig.sways.length < MAX_SWAYS,
  };
}

// Adds a part where one would usually be on the head, for the user to drag
// into place. Null when the rig has all it can hold of that kind.
export function addPart(
  rig: AvatarRig,
  kind: Exclude<RigPart["kind"], "head">,
): { rig: AvatarRig; part: RigPart } | null {
  if (!canAdd(rig)[kind]) return null;
  const { cx, cy, rx, ry } = rig.head;
  if (kind === "eye") {
    const other = rig.eyes[0];
    const eye = other
      ? { ...other, cx: 2 * cx - other.cx }
      : { cx: cx - rx * 0.4, cy: cy - ry * 0.1, rx: rx * 0.22, ry: ry * 0.14 };
    const eyes = [...rig.eyes, eye].sort((a, b) => a.cx - b.cx);
    return {
      rig: { ...rig, eyes },
      part: { kind, index: eyes.indexOf(eye) },
    };
  }
  if (kind === "mouth") {
    const mouth = { cx, cy: cy + ry * 0.5, rx: rx * 0.4, ry: ry * 0.1 };
    return { rig: { ...rig, mouth }, part: { kind } };
  }
  if (kind === "nose") {
    const nose = { cx, cy: cy + ry * 0.15, rx: rx * 0.16, ry: ry * 0.13 };
    return { rig: { ...rig, nose }, part: { kind } };
  }
  const sway = {
    label: "Hair",
    cx,
    cy: cy - ry,
    rx: rx * 0.6,
    ry: ry * 0.3,
    ax: cx,
    ay: cy - ry * 0.7,
  };
  return {
    rig: { ...rig, sways: [...rig.sways, sway] },
    part: { kind, index: rig.sways.length },
  };
}

// Takes a part off the rig. The head stays: everything else hangs off it.
export function removePart(rig: AvatarRig, part: RigPart): AvatarRig {
  if (part.kind === "mouth") return { ...rig, mouth: null };
  if (part.kind === "nose") return { ...rig, nose: null };
  if (part.kind === "eye") {
    return { ...rig, eyes: rig.eyes.filter((_, i) => i !== part.index) };
  }
  if (part.kind === "sway") {
    return { ...rig, sways: rig.sways.filter((_, i) => i !== part.index) };
  }
  return rig;
}

export function renameSway(rig: AvatarRig, index: number, label: string) {
  return {
    ...rig,
    sways: rig.sways.map((sway, i) =>
      i === index ? { ...sway, label } : sway,
    ),
  };
}
