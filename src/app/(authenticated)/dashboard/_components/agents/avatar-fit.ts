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
  type Sway,
} from "~/lib/live-avatar/rig";
import { clearOf, snapRound, whiteLeftOut } from "~/lib/live-avatar/round";
import {
  snapToEdges,
  withLine,
  type Hint,
  type Picture,
} from "~/lib/live-avatar/snap";
import {
  clearOutlines,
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
// once `stopped` says nobody is waiting for it anymore. The parts taken from
// `exact` are in place already.
export async function fitAll(
  rig: AvatarRig,
  picture: Picture,
  stopped?: () => boolean,
  exact?: AvatarRig,
) {
  const inPlace = exact
    ? listParts(exact).map(({ part }) => ovalOf(exact, part))
    : [];
  const turn = (part: RigPart) =>
    ["hand", "nose", "ear", "sway", "mouth", "eye"].indexOf(kindOf(rig, part));
  const loose = listParts(rig)
    .map(({ part }) => part)
    .filter((part) => {
      const oval = ovalOf(rig, part);
      return part.kind !== "head" && !oval?.outline && !inPlace.includes(oval);
    })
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

const unlessStock = (mine: Oval | null, stock: Oval | null) =>
  mine && (mine.outline || moved(mine, stock)) ? mine : null;

// The rig without the mouth, nose and hair it started with, which mark nothing
// on the picture.
export const withoutStock = (rig: AvatarRig): AvatarRig => ({
  ...rig,
  mouth: unlessStock(rig.mouth, DEFAULT_RIG.mouth),
  nose: unlessStock(rig.nose, DEFAULT_RIG.nose),
  sways: rig.sways.filter(
    (sway) =>
      !!sway.outline || DEFAULT_RIG.sways.every((stock) => moved(sway, stock)),
  ),
});

type Shape = Outline | Sway | Sway[] | undefined;
const same = (a: Shape, b: Shape) => JSON.stringify(a) === JSON.stringify(b);

const isOwn = (mine: Oval | null, was: Oval | null | undefined) =>
  mine ? moved(mine, was) || !same(mine.outline, was?.outline) : !!was;

// Which parts the user has drawn, moved or taken off since `base`.
export function ownParts(rig: AvatarRig, base: AvatarRig) {
  return {
    head: isOwn(rig.head, base.head),
    eyes:
      rig.eyes.length !== base.eyes.length ||
      rig.eyes.some((eye, e) => isOwn(eye, base.eyes[e])),
    mouth: isOwn(rig.mouth, base.mouth),
    nose: isOwn(rig.nose, base.nose),
  };
}

// The eyes with the found ones in the place of those that aren't the user's
// own, unless theirs is on that very eye: then it's the other one that is left.
function eyesWith(rig: AvatarRig, found: AvatarRig, base: AvatarRig): Oval[] {
  if (!ownParts(rig, base).eyes) return found.eyes;
  if ([rig, found, base].some(({ eyes }) => eyes.length !== 2)) return rig.eyes;
  const own = rig.eyes.map((eye, e) => isOwn(eye, base.eyes[e]));
  return rig.eyes.map((eye, e) => {
    if (own[e]) return eye;
    const [next, other] = [found.eyes[e]!, found.eyes[1 - e]!];
    return onSpot(next, rig.eyes[1 - e]!) ? other : next;
  });
}

// The swaying parts they have placed or changed since.
const ownSways = (rig: AvatarRig, base: AvatarRig) =>
  withoutStock(rig).sways.filter(
    (sway) => !base.sways.some((was) => same(was, sway)),
  );

// The ones they have taken off or moved away since.
const goneSways = (rig: AvatarRig, base: AvatarRig) =>
  withoutStock(base).sways.filter(
    (was) => !rig.sways.some((sway) => onSpot(sway, was)),
  );

// Whether the user has done anything to the shapes since `base`.
export const isTouched = (rig: AvatarRig, base: AvatarRig) =>
  Object.values(ownParts(rig, base)).some(Boolean) ||
  !same(rig.sways, base.sways);

// Whether two parts lie on the same spot.
const onSpot = (a: Oval, b: Oval) =>
  Math.abs(a.cx - b.cx) < Math.max(a.rx, b.rx) &&
  Math.abs(a.cy - b.cy) < Math.max(a.ry, b.ry);

// Brings what was just found on the picture into a rig the user may have
// worked on: what they drew, moved or took off since `base` stays that way,
// the other parts move to where the face is, and what was missing is added.
export function mergeFound(
  rig: AvatarRig,
  found: AvatarRig,
  base: AvatarRig,
): AvatarRig {
  const own = ownParts(rig, base);
  const { mouth, nose, sways: mine } = withoutStock(rig);
  const known = [...mine, ...withoutStock(base).sways];
  return {
    ...rig,
    head: own.head ? rig.head : found.head,
    eyes: found.eyes.length === 0 ? rig.eyes : eyesWith(rig, found, base),
    mouth: own.mouth ? rig.mouth : (found.mouth ?? mouth),
    nose: own.nose ? rig.nose : (found.nose ?? nose),
    sways: withMore(mine, found.sways, known),
  };
}

// The swaying parts with more of them, except where one is or was already.
const withMore = (mine: Sway[], more: Sway[], known: Sway[]) =>
  [
    ...mine,
    ...more.filter((sway) => !known.some((other) => onSpot(other, sway))),
  ].slice(0, MAX_SWAYS);

// Puts better marks in the place of the ones found before, `base`: what the
// user has drawn, moved, added or taken off since then stays that way, and
// nothing else does.
export function replaceFound(
  rig: AvatarRig,
  found: AvatarRig,
  base: AvatarRig,
): AvatarRig {
  const own = ownParts(rig, base);
  const mine = ownSways(rig, base);
  return {
    ...rig,
    head: own.head ? rig.head : found.head,
    eyes: eyesWith(rig, found, base),
    mouth: own.mouth ? rig.mouth : found.mouth,
    nose: own.nose ? rig.nose : found.nose,
    sways: withMore(mine, found.sways, [...mine, ...goneSways(rig, base)]),
  };
}

// The base that goes with the rig replaceFound gives. What the user took off
// stays in it, or it would count as never found and come back with the next
// marks.
export const replacedBase = (
  rig: AvatarRig,
  found: AvatarRig,
  base: AvatarRig,
): AvatarRig => ({
  ...found,
  ...baseOfOwn(replaceFound(rig, found, base), rig, base),
  sways: [...found.sways, ...goneSways(rig, base)],
});

// What to compare head, eyes, mouth and nose with from now on: the ones that
// are the user's own with what they were before.
function baseOfOwn(now: AvatarRig, rig: AvatarRig, base: AvatarRig) {
  const own = ownParts(rig, base);
  const count = base.eyes.length;
  const paired = [rig, now].every(({ eyes }) => eyes.length === count);
  const eyes = paired
    ? base.eyes.map((was, e) => (isOwn(rig.eyes[e]!, was) ? was : now.eyes[e]!))
    : base.eyes;
  return {
    head: own.head ? base.head : now.head,
    eyes: own.eyes ? eyes : now.eyes,
    mouth: own.mouth ? base.mouth : now.mouth,
    nose: own.nose ? base.nose : now.nose,
  };
}

// The same part once better marks are there, or null when it is gone: what
// sways may have another number then.
export function partAfter(
  part: RigPart,
  before: AvatarRig,
  after: AvatarRig,
): RigPart | null {
  if (part.kind !== "sway") return ovalOf(after, part) && part;
  const was = before.sways[part.index];
  const index = after.sways.findIndex((sway) => was && onSpot(sway, was));
  return index < 0 ? null : { kind: "sway", index };
}

// What a saved avatar is compared with. Which of its shapes were drawn by hand
// isn't known, so every outlined one and everything that sways counts as
// theirs.
export const savedBase = (rig: AvatarRig): AvatarRig => ({
  ...clearOutlines(rig),
  sways: rig.sways.map(asOwn),
});

// For a base: something sways there, and the user has put it there.
const asOwn = (sway: Sway): Sway => ({ ...sway, label: "" });

// What to compare the rig with from now on, so that what the user had done to
// it (see mergeFound) still counts as theirs.
export function nextBase(
  now: AvatarRig,
  rig: AvatarRig,
  base: AvatarRig,
): AvatarRig {
  const mine = ownSways(rig, base);
  return {
    ...now,
    ...baseOfOwn(now, rig, base),
    sways: [
      ...now.sways.map((sway) =>
        mine.some((other) => onSpot(other, sway)) ? asOwn(sway) : sway,
      ),
      ...base.sways,
    ],
  };
}
