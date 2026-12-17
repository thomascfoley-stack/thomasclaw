import { DEFAULT_RIG, type AvatarRig, type Oval } from "~/lib/live-avatar/rig";
import {
  headFrame,
  isFramed,
  middleFrame,
  reframe,
  wholeFrame,
  type Frame,
} from "./avatar-frame";
import { cutPhoto, loadPicture, pieceOf, type Photo } from "./avatar-upload";
import { findDrawing, loadDrawing } from "./find-drawing";
import { fitAway } from "./fit-away";
import { findKnownFace, loadKnownFace } from "./known-face";
import {
  NoAnswer,
  recognise,
  rigOf,
  type Ask,
  type FoundParts,
} from "./recognise";
import { PARTS, type PartName } from "./recognise-doubts";
import { middle, shared, type Box } from "./recognise-shapes";

// Marks on a square of a photo.
export interface Marks {
  rig: AvatarRig;
  frame: Frame;
}
// unsure: it may be the face, and the marks may be off. none: nothing was
// found, and the marks are only where to start from.
export interface MarkedFace extends Marks {
  state: "sure" | "unsure" | "none";
  // The marks are in about the right place, but their edges aren't worth
  // keeping when a model says where the parts are.
  rough?: boolean;
}

// From here on a finder's marks are taken as they are: on drawings 1 in 200 of
// those were wrong, on photos of people none.
const SURE = 0.9;
// The people finder was never wrong about a photo from here on either. About
// drawings of people it was, so the other one gets to say first.
const SURE_PHOTO = 0.7;
// From here on marks are a better start than none: three in four are right or
// close.
const GUESS = 0.2;
// The drawings finder doubts itself on photos of animals, where it is seldom
// in the wrong place.
const GUESS_DRAWING = 0.1;

// The finders may take this long together, in milliseconds. On a slow
// connection what they need is still on its way then.
const PATIENCE = 10_000;
// The second one gets at least this long: it may have all it needs.
const TURN = 1_000;

// Null when it fails or takes too long.
const inTime = <T>(work: Promise<T>, limit: number) =>
  Promise.race([
    work.catch(() => null),
    new Promise<null>((done) => setTimeout(done, limit, null)),
  ]);

// Fetches what the finders need, so that it is there when a picture comes.
export const loadFinders = () =>
  Promise.allSettled([loadKnownFace(), loadDrawing()]);

// Finds the face in a photo without anything leaving the browser, wherever it
// is and however small, and the square to keep around it. With `kept` that
// square is settled, and only the face in there counts.
export async function findFace(
  photo: Photo,
  kept?: Frame,
): Promise<MarkedFace> {
  const marked = (state: MarkedFace["state"], { rigOn }: Found) => ({
    state,
    ...marksOf(photo, rigOn, kept),
  });
  const begun = performance.now();
  const person = await inTime(findKnownFace(photo, kept), PATIENCE);
  if (person && person.sure >= SURE) return marked("sure", person);
  const left = PATIENCE - (performance.now() - begun);
  const drawing = await inTime(drawingIn(photo, kept), Math.max(TURN, left));
  if (drawing && drawing.sure >= SURE) return marked("sure", drawing);
  if (person && person.sure >= SURE_PHOTO) return marked("sure", person);
  const guess = person && person.sure >= GUESS ? person : null;
  const best = drawing && drawing.sure > (guess?.sure ?? 0) ? drawing : guess;
  if (best && best.sure >= GUESS_DRAWING)
    return { ...marked("unsure", best), rough: best.sure < GUESS };
  return {
    state: "none",
    rig: DEFAULT_RIG,
    frame: kept ?? middleFrame(photo),
  };
}

interface Found {
  // 0 to 1.
  sure: number;
  // The face as a rig on a square of the photo.
  rigOn: (frame: Frame) => AvatarRig;
}

// This finder takes a whole picture, so it gets the square that counts as one.
async function drawingIn(photo: Photo, kept?: Frame): Promise<Found | null> {
  if (!kept) return findDrawing(photo);
  const piece = pieceOf(photo, kept);
  const found = await findDrawing(piece);
  return found && { ...found, rigOn: () => found.rigOn(wholeFrame(piece)) };
}

function marksOf(photo: Photo, rigOn: Found["rigOn"], kept?: Frame): Marks {
  const around = () => {
    const whole = wholeFrame(photo);
    const rig = rigOn(whole);
    return isFramed(photo, whole, rig) ? whole : headFrame(photo, whole, rig);
  };
  const frame = kept ?? around();
  return { rig: rigOn(frame), frame };
}

export interface Looked {
  // outside: the face is past the square that has to stay. The others: no
  // face, or why the model didn't look (NoAnswer).
  state: "found" | "noFace" | "outside" | NoAnswer["state"];
  // The marks that still look odd.
  doubts: FoundParts["doubts"];
  // The model that got the picture, when it isn't the main one.
  otherModel: string | null;
}

// Has the person's own AI model look at a face the finders weren't sure of.
// Better marks go to `onMarks` as they come, on the same square or, while
// `mayMove` says so, on one around the head.
export async function lookCloser(
  photo: Photo,
  ask: Ask,
  {
    face,
    kept,
    mayMove,
    onMarks,
    signal,
  }: {
    face: MarkedFace;
    // As for findFace.
    kept?: Frame;
    mayMove: () => boolean;
    onMarks: (marks: Marks) => void;
    signal: AbortSignal;
  },
): Promise<Looked> {
  const seen = kept ? pieceOf(photo, kept) : photo;
  const whole = wholeFrame(seen);
  let { frame } = face;
  const ownOn = (square: Frame) =>
    face.state === "none" || face.rough
      ? null
      : reframe(face.rig, face.frame, square);
  const marksOn = (found: FoundParts): Marks | null => {
    const all = rigOf(found, whole);
    const on = (square: Frame) => {
      const rig = kept ? all : reframe(all, whole, square);
      const own = ownOn(square);
      return { rig: own ? withEdgesOf(rig, own) : rig, frame: square };
    };
    if (kept || isFramed(photo, frame, on(frame).rig)) return on(frame);
    if (mayMove()) {
      frame = headFrame(photo, whole, all);
      return on(frame);
    }
    const [x, y] = middle(found.head);
    const inside = (at: number) => at > 0 && at < frame.side;
    return inside(x - frame.x) && inside(y - frame.y) ? on(frame) : null;
  };
  const show = (found: FoundParts) => {
    const marks = marksOn(found);
    if (marks) onMarks(marks);
    return marks;
  };

  // Noted as the answers come: whatever becomes of the look, the person has to
  // be told who got their picture.
  let otherModel: string | null = null;
  const asking: Ask = async (question, signal) => {
    const answer = await ask(question, signal);
    if ("otherModel" in answer) otherModel ??= answer.otherModel;
    return answer;
  };
  const ended = (state: Looked["state"], doubts: Looked["doubts"] = []) => ({
    state,
    doubts,
    otherModel,
  });
  let found: FoundParts | null;
  try {
    found = await recognise(seen, asking, { onStage: show, signal });
  } catch (error) {
    if (!(error instanceof NoAnswer)) throw error;
    return ended(error.state);
  }
  if (!found) return ended("noFace");
  const marks = show(found);
  if (!marks) return ended("outside");

  // Of ears, hair and hands the model only says roughly where they are.
  const { rig } = marks;
  const fit = async () => {
    const picture = await loadPicture(cutPhoto(photo, frame));
    const exact = { ...rig, sways: [] };
    return picture && fitAway(rig, picture, () => signal.aborted, exact);
  };
  const fitted = await fit().catch(() => null);
  signal.throwIfAborted();
  if (fitted?.fitted.length) onMarks({ rig: fitted.rig, frame });
  const own = ownOn(frame);
  const doubts = PARTS.filter(
    (part) => found.doubts.includes(part) || (own && isApart(part, rig, own)),
  );
  return ended("found", doubts);
}

// From here on two marks are about the same thing (see shared).
const SAME = 0.5;

const boxOf = ({ cx, cy, rx, ry }: Oval): Box => [
  cx - rx,
  cy - ry,
  cx + rx,
  cy + ry,
];
const listed = (mark: Oval | null | undefined) => (mark ? [mark] : []);

// A model says better what is where, and a finder where exactly its edge is:
// what both have marked keeps the finder's edge.
function withEdgesOf(rig: AvatarRig, own: AvatarRig): AvatarRig {
  const finer = <T extends Oval>(mark: T, marks: T[]) =>
    marks.find((other) => shared(boxOf(mark), boxOf(other)) >= SAME) ?? mark;
  return {
    ...rig,
    eyes: rig.eyes.map((eye) => finer(eye, own.eyes)),
    mouth: rig.mouth && finer(rig.mouth, listed(own.mouth)),
    nose: rig.nose && finer(rig.nose, listed(own.nose)),
    sways: rig.sways.map((sway) => finer(sway, own.sways)),
  };
}

// Whether the finder has marked such a part too, but somewhere else: then one
// of them is wrong.
function isApart(part: PartName, rig: AvatarRig, own: AvatarRig) {
  const low = part === "mouth" || part === "nose";
  const mark = low ? rig[part] : rig.eyes[part === "eye0" ? 0 : 1];
  const others = low ? listed(own[part]) : own.eyes;
  return (
    !!mark &&
    others.length > 0 &&
    others.every((other) => shared(boxOf(mark), boxOf(other)) === 0)
  );
}
