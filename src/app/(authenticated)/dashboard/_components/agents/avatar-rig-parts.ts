import {
  boxOf,
  holds,
  mapOutline,
  middleNear,
  nearestOn,
  type Outline,
} from "~/lib/live-avatar/outline";
import {
  cutOrder,
  fitRig,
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

// What a drag changes: where the part is, its size by one of the corners
// around it, or (a swaying part only) where it is attached.
export type RigCorner = "nw" | "ne" | "sw" | "se";
export type RigGrip = "move" | "anchor" | RigCorner;

export const PART_COLOURS: Record<RigPart["kind"], string> = {
  head: "#ffffff",
  eye: "#4ade80",
  mouth: "#f472b6",
  nose: "#facc15",
  sway: "#38bdf8",
};

const HAND_COLOUR = "#a78bfa";

export const colourOf = (rig: AvatarRig, part: RigPart) =>
  part.kind === "sway" && rig.sways[part.index]?.hand
    ? HAND_COLOUR
    : PART_COLOURS[part.kind];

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

// The part at a place on the picture: the smallest one there, since a small
// part often lies on a larger one. The head is under everything, so it
// doesn't count.
export function partAt(rig: AvatarRig, x: number, y: number): RigPart | null {
  let best: { part: RigPart; size: number } | null = null;
  for (const { part } of listParts(rig)) {
    const oval = ovalOf(rig, part);
    if (!oval || part.kind === "head") continue;
    const { cx, cy, rx, ry, outline } = oval;
    const here = outline
      ? holds(outline, x, y)
      : Math.hypot((x - cx) / rx, (y - cy) / ry) < 1;
    if (here && (!best || rx * ry < best.size)) best = { part, size: rx * ry };
  }
  return best?.part ?? null;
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

// The oval with its outline, if it has one, stretched by one of its corners.
// The corner across from it stays where it is.
function stretch(oval: Oval | Sway, corner: RigCorner, dx: number, dy: number) {
  const right = corner.endsWith("e") ? 1 : -1;
  const down = corner.startsWith("s") ? 1 : -1;
  const rx = Math.max(0.005, oval.rx + (right * dx) / 2);
  const ry = Math.max(0.005, oval.ry + (down * dy) / 2);
  const cx = oval.cx + right * (rx - oval.rx);
  const cy = oval.cy + down * (ry - oval.ry);
  return {
    ...oval,
    cx,
    cy,
    rx,
    ry,
    ...(oval.outline && {
      outline: mapOutline(
        oval.outline,
        (x) => cx + ((x - oval.cx) * rx) / oval.rx,
        (y) => cy + ((y - oval.cy) * ry) / oval.ry,
      ),
    }),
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
  if (grip !== "move" && grip !== "anchor") {
    return withOval(rig, part, stretch(oval, grip, dx, dy));
  }
  if (grip === "move" && oval.outline) {
    // Pushed past the edge of the picture, a drawn outline would be flattened
    // against it.
    const box = boxOf(oval.outline);
    dx = Math.min(1 - box.x1, Math.max(-box.x0, dx));
    dy = Math.min(1 - box.y1, Math.max(-box.y0, dy));
  }
  const anchored = "ax" in oval ? { ax: oval.ax + dx, ay: oval.ay + dy } : {};
  if (grip === "anchor") return withOval(rig, part, { ...oval, ...anchored });
  return withOval(rig, part, {
    ...oval,
    ...anchored,
    cx: oval.cx + dx,
    cy: oval.cy + dy,
    ...(oval.outline && {
      outline: mapOutline(
        oval.outline,
        (x) => x + dx,
        (y) => y + dy,
      ),
    }),
  });
}

// Where a swaying part with this outline would hang from: the point of it
// nearest the middle of the head or, for a hand, the middle of the end
// nearest the body below the head.
function rootOf(rig: AvatarRig, sway: Sway, outline: Outline) {
  const { cx, cy, ry } = rig.head;
  if (!sway.hand) return nearestOn(outline, cx, cy);
  const end = nearestOn(outline, cx, Math.min(1, cy + 1.15 * ry));
  const box = boxOf(outline);
  const close = 0.16 * Math.hypot(box.x1 - box.x0, box.y1 - box.y0);
  return middleNear(outline, end, close);
}

// Gives a part an exact outline. A swaying part drawn from scratch is hung
// from the likeliest point, and from then on that follows its shape until
// the user puts it somewhere else.
export function setOutline(
  rig: AvatarRig,
  part: RigPart,
  outline: Outline,
  fresh: boolean,
): AvatarRig {
  const oval = ovalOf(rig, part);
  if (!oval) return rig;
  let root: { x: number; y: number } | null = null;
  if ("ax" in oval) {
    const was = oval.outline && rootOf(rig, oval, oval.outline);
    const placed = was && Math.hypot(was.x - oval.ax, was.y - oval.ay) > 0.01;
    if (fresh || (was && !placed)) root = rootOf(rig, oval, outline);
  }
  return fitRig(
    withOval(rig, part, {
      ...oval,
      outline,
      ...(root && { ax: root.x, ay: root.y }),
    }),
  );
}

// Back to the plain oval around the part.
export function clearOutline(rig: AvatarRig, part: RigPart): AvatarRig {
  const oval = ovalOf(rig, part);
  return oval ? withOval(rig, part, { ...oval, outline: undefined }) : rig;
}

export const clearOutlines = (rig: AvatarRig) =>
  listParts(rig).reduce((next, { part }) => clearOutline(next, part), rig);

// Puts a cut-out part in front of every other one. Only the ones brought
// forward before get a number, so shapes drawn later still land where they
// usually would among the rest.
export function bringToFront(rig: AvatarRig, part: RigPart): AvatarRig {
  const order = cutOrder(rig).filter(
    (other) => !samePart(other, part) && ovalOf(rig, other)?.front,
  );
  return [...order, part].reduce<AvatarRig>((next, item, index) => {
    const oval = ovalOf(next, item);
    return oval ? withOval(next, item, { ...oval, front: index + 1 }) : next;
  }, rig);
}

// Which kinds of part can still be added to a rig.
export function canAdd(rig: AvatarRig) {
  return {
    eye: rig.eyes.length < 2,
    mouth: !rig.mouth,
    nose: !rig.nose,
    sway: rig.sways.length < MAX_SWAYS,
    hand:
      rig.sways.length < MAX_SWAYS &&
      rig.sways.filter((sway) => sway.hand).length < 2,
  };
}

const MOVING = "Moving part";

// Adds a part where one would usually be on the head, for the user to drag
// into place. Null when the rig has all it can hold of that kind.
export function addPart(
  rig: AvatarRig,
  kind: Exclude<RigPart["kind"], "head"> | "hand",
): { rig: AvatarRig; part: RigPart } | null {
  if (!canAdd(rig)[kind]) return null;
  const { cx, cy, rx, ry } = rig.head;
  if (kind === "eye") {
    const other = rig.eyes[0];
    const eye = other
      ? {
          ...other,
          cx: 2 * cx - other.cx,
          outline:
            other.outline &&
            mapOutline(
              other.outline,
              (x) => 2 * cx - x,
              (y) => y,
            ),
        }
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
  if (kind === "hand") {
    // On the side that has none yet.
    const side = rig.sways.some((sway) => sway.hand && sway.cx > cx) ? -1 : 1;
    const hand = {
      label: side > 0 ? "Right hand" : "Left hand",
      hand: true,
      cx: cx + side * rx * 1.15,
      cy: cy + ry * 0.75,
      rx: rx * 0.25,
      ry: ry * 0.3,
      ax: cx + side * rx,
      ay: cy + ry * 1.1,
    };
    return {
      rig: fitRig({ ...rig, sways: [...rig.sways, hand] }),
      part: { kind: "sway", index: rig.sways.length },
    };
  }
  const taken = rig.sways.filter(({ label }) => label.startsWith(MOVING));
  const sway = {
    label: taken.length > 0 ? `${MOVING} ${taken.length + 1}` : MOVING,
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

// Whether any part of the rig follows an exact outline yet.
export const hasShapes = (rig: AvatarRig) =>
  listParts(rig).some(({ part }) => !!ovalOf(rig, part)?.outline);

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
