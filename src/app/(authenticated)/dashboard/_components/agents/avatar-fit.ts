import { mendPicture } from "~/lib/live-avatar/mend";
import {
  boxOf,
  hullOf,
  ovalRing,
  plugged,
  type Outline,
} from "~/lib/live-avatar/outline";
import { distanceTo, fillOutline } from "~/lib/live-avatar/raster";
import {
  cutOrder,
  DEFAULT_RIG,
  MAX_SWAYS,
  type AvatarRig,
  type Oval,
} from "~/lib/live-avatar/rig";
import { clearOf, snapRound, whiteLeftOut } from "~/lib/live-avatar/round";
import {
  snapToEdges,
  withLine,
  type Hint,
  type Picture,
} from "~/lib/live-avatar/snap";
import {
  listParts,
  ovalOf,
  samePart,
  setOutline,
  type RigPart,
} from "./avatar-rig-parts";

// Cells along each side of the sheet a part is handed over on.
export const SHEET = 256;

// When a part's real edge is taken without asking: how closely it agrees with
// where the part was said to be, how clear an edge it runs along, how clean
// its shape is (see hullOf), how much may have been missed and in how many
// pieces it may come. Soft shading and busy detail, as around a painted nose
// or in curly hair, give edges that mean little, and then the plain oval does
// better.
interface Enough {
  match: number;
  clear: number;
  filled: number;
  missed: number;
  rings: number;
}
type Fitted = Exclude<RigPart["kind"], "head"> | "ear" | "hand";
const ENOUGH: Record<Fitted, Enough> = {
  eye: { match: 0.45, clear: 0.65, filled: 0.9, missed: 0.14, rings: 3 },
  mouth: { match: 0.12, clear: 0.75, filled: 0.4, missed: 0.2, rings: 3 },
  nose: { match: 0.6, clear: 0.85, filled: 0.9, missed: 0.05, rings: 1 },
  ear: { match: 0.5, clear: 0.7, filled: 0.6, missed: 0.1, rings: 1 },
  sway: { match: 0.6, clear: 0.7, filled: 0.6, missed: 0.1, rings: 1 },
  hand: { match: 0.33, clear: 0.95, filled: 0.3, missed: 0.15, rings: 3 },
};
// A nose that lies over an eye has to be cut out for the eye to blink behind
// it, so there a good edge will do.
const OVER_EYE: Enough = { ...ENOUGH.nose, clear: 0.65 };
// The eye behind it shows less of its own edge to go by.
const BEHIND_NOSE: Enough = { ...ENOUGH.eye, clear: 0.55 };

// What a part is fitted as: hands and ears are moving parts of their own kind.
function kindOf(rig: AvatarRig, part: RigPart) {
  if (part.kind !== "sway") return part.kind;
  const sway = rig.sways[part.index];
  if (sway?.hand) return "hand";
  return /\bear\b/i.test(sway?.label ?? "") ? "ear" : "sway";
}

// How much taller one eye may be than the other.
const UNEVEN = 1.3;

const overlaps = (a: Oval, b: Oval) =>
  Math.hypot((a.cx - b.cx) / (a.rx + b.rx), (a.cy - b.cy) / (a.ry + b.ry)) < 1;

const ring = (oval: Oval): Outline => [ovalRing(oval)];

const hintOf = (outline: Outline): Hint => ({
  mask: fillOutline(outline, SHEET).map((cover) => (cover >= 0.5 ? 1 : 0)),
  side: SHEET,
});

// How much of an outline and of where a part was said to be is shared, 0 to 1,
// leaving out what lies in front.
function agreement(
  outline: Outline,
  said: ArrayLike<number>,
  front: Uint8Array | null,
) {
  let both = 0;
  let either = 0;
  fillOutline(outline, SHEET).forEach((cover, i) => {
    if (front?.[i]) return;
    const here = said[i] ? 1 : 0;
    both += Math.min(cover, here);
    either += Math.max(cover, here);
  });
  return either > 0 ? both / either : 0;
}

// What covers a part: the exact shapes of the ones in front of it, with a
// cell to spare for the blur of their edges. Null when nothing does.
export function frontOf(rig: AvatarRig, part: RigPart): Uint8Array | null {
  // A part that is still an oval has no place in the order yet, so it gets
  // the one it will have once it is drawn.
  const own = ovalOf(rig, part);
  const order = cutOrder(
    own && !own.outline ? setOutline(rig, part, ring(own), false) : rig,
  );
  const place = order.findIndex((other) => samePart(other, part));
  const covers = order
    .slice(place + 1)
    .map((other) => fillOutline(ovalOf(rig, other)?.outline ?? [], SHEET));
  if (covers.length === 0) return null;
  const far = distanceTo(
    (i) => covers.some((cover) => cover[i]! >= 0.5),
    SHEET,
    SHEET,
  );
  return Uint8Array.from(far, (away) => (away < 1.5 ? 1 : 0));
}

// The real edge of a part, from a rough shape of it, or from a brush stroke
// over it when `reach` says how far past that it may go. There are two ways
// to look for it, by colour and by going around its rim; the one that ends up
// on the clearest edge is the one that understood the picture.
export function snapPart(
  rig: AvatarRig,
  part: RigPart,
  picture: Picture,
  hint: Hint,
  reach: number | null,
) {
  const front = frontOf(rig, part);
  const how =
    reach === null
      ? ({ kind: "fit" } as const)
      : ({ kind: "brush", reach, plain: part.kind === "sway" } as const);
  const byColour = snapToEdges(picture, hint, how, front);
  // A hand or a strand of hair has no simple rim to go around.
  const open = !["hand", "sway"].includes(kindOf(rig, part));
  // How much it counts to be the shape that was said. A mouth is often a thin
  // line somewhere in the oval that was put around it.
  const trust = part.kind === "mouth" ? 0.5 : 0.7;
  const said = front
    ? Uint8Array.from(hint.mask, (on, i) => (on && !front[i] ? 1 : 0))
    : hint.mask;
  // Where another eye is, or something that lies in front.
  const others = Uint8Array.from({ length: SHEET * SHEET }, (_, i) =>
    front?.[i] ? 1 : 0,
  );
  if (part.kind === "eye") {
    rig.eyes.forEach((eye, e) => {
      if (e === part.index) return;
      fillOutline(eye.outline ?? ring(eye), SHEET).forEach((cover, i) => {
        if (cover > 0) others[i] = 1;
      });
    });
  }
  const ways = [
    byColour,
    front && snapToEdges(picture, hint, how),
    // The colours may have found the right thing but with some of its soft
    // shading, so the rim is also looked for from there.
    open && byColour
      ? snapRound(picture, hintOf(byColour.outline), null, front)
      : null,
    open ? snapRound(picture, hint, reach, front) : null,
  ].flatMap((found) => {
    if (!found) return [];
    const solid = plugged(found.outline);
    const { hull, filled } = hullOf(solid);
    // An eye has no dents, so any the picture seems to give it are lashes or
    // glints.
    const outline = part.kind === "eye" && filled > 0.75 ? hull : solid;
    const clear = clearOf(
      picture,
      outline,
      front && { mask: front, side: SHEET },
    );
    if (clear < 0.25) return [];
    const match = agreement(outline, said, front);
    const missed = Math.max(
      reach === null && "missed" in found ? found.missed : 0,
      part.kind === "eye"
        ? whiteLeftOut(picture, outline, { mask: others, side: SHEET })
        : 0,
    );
    const shape = part.kind === "eye" ? filled ** 2 : filled ** 0.5;
    return [
      {
        outline,
        match,
        filled,
        clear,
        missed,
        rings: outline.length,
        // A stroke goes over most of what is meant, so the further a shape
        // goes beyond it the clearer its edge has to be.
        score:
          (reach === null
            ? clear * shape * (1 - trust + trust * match)
            : clear + 0.07 * Math.log2(Math.max(match, 0.01))) - missed,
      },
    ];
  });
  // Earlier ones win a near tie.
  const best = ways.reduce<(typeof ways)[number] | null>(
    (best, way) => (best && way.score < best.score + 0.04 ? best : way),
    null,
  );
  if (!best || part.kind !== "nose") return best;
  // A nose slides over the face, and would leave its line behind.
  const covers = front && { mask: front, side: SHEET };
  return { ...best, outline: withLine(picture, best.outline, covers) };
}

type Found = NonNullable<ReturnType<typeof snapPart>>;

// How many times smaller a picture is looked at when it is too poor to see a
// part's edge in as it is (see mendPicture).
const SMALLER = [1, 2, 3];

// The edge of a part on the first version of the picture that shows a good
// one: as it is, else in better light, else smaller as well. Null when none
// does.
function findGood(
  rig: AvatarRig,
  part: RigPart,
  picture: Picture,
  good: (found: Found) => boolean,
): Found | null {
  const oval = ovalOf(rig, part);
  if (!oval) return null;
  const outline = oval.outline ?? ring(oval);
  const look = (at: Picture) => {
    const found = snapPart(rig, part, at, hintOf(outline), null);
    return found && good(found) ? found : null;
  };
  const asIs = look(picture);
  if (asIs) return asIs;
  for (const times of SMALLER) {
    const found = look(mendPicture(picture, boxOf(outline), times));
    if (found) return found;
  }
  return null;
}

// Pulls a part's shape onto the edge of what it lies on. Null when nothing
// there stands out from its surroundings.
export function fitPart(
  rig: AvatarRig,
  part: RigPart,
  picture: Picture,
): AvatarRig | null {
  const found = findGood(rig, part, picture, ({ filled }) => filled > 0.3);
  return (
    found && setOutline(rig, part, found.outline, !ovalOf(rig, part)?.outline)
  );
}

// Does the same for every part that is still a plain oval, leaving alone the
// ones whose real edge is in doubt. What may cover something else goes first,
// so that an eye behind a nose ends where the nose begins. The page gets to
// draw between one part and the next, and it ends early, with nothing fitted,
// once `stopped` says nobody is waiting for it anymore.
export async function fitAll(
  rig: AvatarRig,
  picture: Picture,
  stopped?: () => boolean,
) {
  const turn = (part: RigPart) =>
    ["hand", "nose", "ear", "sway", "mouth", "eye"].indexOf(kindOf(rig, part));
  const loose = listParts(rig)
    .map(({ part }) => part)
    .filter((part) => part.kind !== "head" && !ovalOf(rig, part)?.outline)
    .sort((a, b) => turn(a) - turn(b));

  let next = rig;
  let beforeEyes = rig;
  const fitted: RigPart[] = [];
  for (const part of loose) {
    const kind = kindOf(rig, part);
    if (kind === "head") continue;
    await new Promise((done) => setTimeout(done));
    if (stopped?.()) return { rig, fitted: [] };
    const own = ovalOf(next, part);
    let enough = ENOUGH[kind];
    if (kind === "nose" && own && next.eyes.some((eye) => overlaps(eye, own))) {
      enough = OVER_EYE;
    } else if (
      kind === "eye" &&
      own &&
      next.nose?.outline &&
      overlaps(own, next.nose)
    ) {
      enough = BEHIND_NOSE;
    }
    const shape = findGood(
      next,
      part,
      picture,
      (found) =>
        found.match >= enough.match &&
        found.clear >= enough.clear &&
        found.filled >= enough.filled &&
        found.missed <= enough.missed &&
        found.rings <= enough.rings,
    );
    if (!shape) continue;
    next = setOutline(next, part, shape.outline, true);
    if (part.kind !== "eye") beforeEyes = next;
    fitted.push(part);
  }
  // Two eyes blink alike only if both are fitted or neither is.
  const isEye = (part: RigPart) => part.kind === "eye";
  const heights = next.eyes.map(({ ry }) => ry);
  // Unless one is partly hidden, eyes are about as tall as each other; if not,
  // a brow or a shadow was taken for part of one.
  const uneven =
    fitted.some(isEye) &&
    !next.eyes.some((eye) => next.nose?.outline && overlaps(eye, next.nose)) &&
    Math.max(...heights) > Math.min(...heights) * UNEVEN;
  if (uneven || fitted.filter(isEye).length < loose.filter(isEye).length) {
    return {
      rig: beforeEyes,
      fitted: fitted.filter((part) => !isEye(part)),
    };
  }
  return { rig: next, fitted };
}

// Whether the user has put an oval somewhere else than it was.
const moved = (mine: Oval, was: Oval | null | undefined) =>
  mine.cx !== was?.cx ||
  mine.cy !== was.cy ||
  mine.rx !== was.rx ||
  mine.ry !== was.ry;

// The rig without the hair it started with, which marks nothing on the
// picture.
export const withoutStock = (rig: AvatarRig): AvatarRig => ({
  ...rig,
  sways: rig.sways.filter(
    (sway) =>
      !!sway.outline || DEFAULT_RIG.sways.every((stock) => moved(sway, stock)),
  ),
});

// Brings what was just found on the picture into a rig the user may have
// worked on: what they drew, moved or took off since `base` stays that way,
// the other ovals move to where the face is, and what was missing is added.
export function mergeFound(
  rig: AvatarRig,
  found: AvatarRig,
  base: AvatarRig,
): AvatarRig {
  const keep = (mine: Oval | null, theirs: Oval | null, was: Oval | null) => {
    if (!mine) return was ? null : theirs;
    return mine.outline || moved(mine, was) ? mine : (theirs ?? mine);
  };
  const ownEyes =
    rig.eyes.length !== base.eyes.length ||
    rig.eyes.some((eye, e) => !!eye.outline || moved(eye, base.eyes[e]));
  const mine = withoutStock(rig).sways;
  const known = [...mine, ...withoutStock(base).sways];
  const covered = (oval: Oval) =>
    known.some(
      (sway) =>
        Math.abs(sway.cx - oval.cx) < Math.max(sway.rx, oval.rx) &&
        Math.abs(sway.cy - oval.cy) < Math.max(sway.ry, oval.ry),
    );
  return {
    ...rig,
    head: keep(rig.head, found.head, base.head) ?? rig.head,
    eyes: ownEyes || found.eyes.length === 0 ? rig.eyes : found.eyes,
    mouth: keep(rig.mouth, found.mouth, base.mouth),
    nose: keep(rig.nose, found.nose, base.nose),
    sways: [...mine, ...found.sways.filter((sway) => !covered(sway))].slice(
      0,
      MAX_SWAYS,
    ),
  };
}
