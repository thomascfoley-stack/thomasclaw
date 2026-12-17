import type { RouterOutputs } from "~/clients/trpc";
import { fitRig, type AvatarRig } from "~/lib/live-avatar/rig";
import type {
  AvatarPart,
  ReadAvatarPartInput,
} from "~/server/api/routers/trustclaw/readAvatarPart.schema";
import { wholeFrame, type Frame } from "./avatar-frame";
import type { Photo } from "./avatar-upload";
import {
  readCheck,
  readEyes,
  readFine,
  readLook,
  readMouth,
  type Checked,
  type SwingingPart,
} from "./recognise-answers";
import {
  doubtsAbout,
  PARTS,
  ringOf,
  type Marks,
  type PartName,
} from "./recognise-doubts";
import {
  boxAround,
  curveThrough,
  fromSheet,
  long,
  middle,
  moveBox,
  ovalIn,
  shared,
  SHEET,
  tall,
  toSheet,
  union,
  wide,
  type Box,
  type Point,
} from "./recognise-shapes";
import { lookSheet, marksSheet, pairSheet } from "./recognise-sheets";

// Finds the face in a photo with the person's own AI model: a look at the
// whole picture, a close-up of the eyes and one of nose and mouth at the same
// time, and one last look: at the marks if something about them is odd, else
// at each eye on its own, as large as it gets.

type Answer = RouterOutputs["trustclaw"]["readAvatarPart"];

// Puts one picture before the model (the readAvatarPart procedure).
export type Ask = (
  question: ReadAvatarPartInput,
  signal: AbortSignal,
) => Promise<Answer>;

export interface FoundParts extends Marks {
  what: string;
  // What would sway, and hands. Boxes: their edges are for fitAll to find.
  parts: SwingingPart[];
  hands: SwingingPart[];
  // The marks that still look odd, for the person to check.
  doubts: PartName[];
}

// Why nothing was recognised, when it isn't that there is no face.
export class NoAnswer extends Error {
  constructor(readonly state: Exclude<Answer["state"], "answered">) {
    super(state);
    this.name = "NoAnswer";
  }
}

const MOST_REQUESTS = 4;
// All of it takes this long at most, in milliseconds.
const LIMIT = 10_000;
// Another try at the first look, and the last look, are only begun when they
// can still end.
const RETRY_TAKES = 6_000;
const LAST_TAKES = 2_500;
// A head smaller than this in the picture is looked at again before its parts.
const SMALL = 0.3;
// A correction drawn on a picture that shows all of the face is only taken
// where it says something else than the mark from the close-up.
const SAME = 0.6;

const TAGS = { eye0: "1", eye1: "2", mouth: "M", nose: "N" } as const;

const around = (box: Box, side: number): Frame => {
  const [x, y] = middle(box);
  return { x: x - side / 2, y: y - side / 2, side };
};
const oval = (box: Box) => ovalIn(box, 48);

// Null when there is no face. Throws NoAnswer when the first look got no
// answer, and the signal's reason once that is aborted: from then on nothing is
// asked and onStage isn't called. When a later look fails or takes too long,
// the marks stay as they were before it.
export async function recognise(
  photo: Photo,
  ask: Ask,
  {
    onStage = () => undefined,
    signal,
  }: {
    // Called with what is known so far, to show it at once.
    onStage?: (found: FoundParts) => void;
    signal?: AbortSignal;
  } = {},
): Promise<FoundParts | null> {
  signal?.throwIfAborted();
  const begun = performance.now();
  const left = () => LIMIT - (performance.now() - begun);
  const over = new AbortController();
  const stop = () => over.abort();
  const timer = setTimeout(stop, LIMIT);
  signal?.addEventListener("abort", stop, { once: true });

  let requests = 0;
  const send = async (part: AvatarPart, image: string) => {
    if (over.signal.aborted) throw new NoAnswer("failed");
    requests += 1;
    const answer = await unlessStopped(
      ask({ image, part }, over.signal),
      over.signal,
    );
    if (answer.state !== "answered") throw new NoAnswer(answer.state);
    return answer.answer;
  };

  try {
    const look = await firstLook();
    signal?.throwIfAborted();
    if (!look) return null;
    const rough: FoundParts = { ...look, doubts: [] };
    onStage(rough);

    const close = await closeUps(rough);
    signal?.throwIfAborted();
    const doubts = new Set([
      ...doubtsAbout(photo, close),
      // The two looks at a part were asked apart: where they disagree, one of
      // them is wrong.
      ...PARTS.filter((part) => {
        const [was, now] = [ringOf(rough, part), ringOf(close, part)];
        return was && now && apart(boxAround(was), boxAround(now)) > 0.7;
      }),
    ]);
    const found = { ...close, doubts: [...doubts] };
    onStage(found);
    signal?.throwIfAborted();
    if (requests >= MOST_REQUESTS || left() < LAST_TAKES) return found;

    const last = await (doubts.size ? checked(found) : finer(found)).catch(
      () => null,
    );
    signal?.throwIfAborted();
    return last ? { ...last, doubts: doubtsAbout(photo, last) } : found;
  } catch (error) {
    signal?.throwIfAborted();
    throw error instanceof NoAnswer ? error : new NoAnswer("failed");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }

  // What is where, from all of the photo, or up close when the head is small.
  async function firstLook() {
    let frame = wholeFrame(photo);
    const at = async (where: Frame) =>
      readLook(await send({ step: "look" }, lookSheet(photo, where)));
    let look = await at(frame);
    if (!look && left() > RETRY_TAKES) look = await at(frame);
    if (!look) throw new NoAnswer("failed");
    if (look === "none") return null;
    // The close-ups need two more requests.
    if (long(look.head) < SMALL * SHEET && requests + 2 < MOST_REQUESTS) {
      const head = moveBox(look.head, fromSheet(frame));
      const nearer = around(head, 1.7 * long(head));
      const again = await at(nearer).catch(() => null);
      if (again && again !== "none") [look, frame] = [again, nearer];
    }
    const put = fromSheet(frame);
    const ring = (box: Box) => oval(moveBox(box, put));
    const place = (part: SwingingPart): SwingingPart => ({
      ...part,
      box: moveBox(part.box, put),
      joint: part.joint && put(part.joint),
    });
    return {
      what: look.what,
      head: moveBox(look.head, put),
      eyes: look.eyes.map(ring),
      mouth: look.mouth && ring(look.mouth),
      nose: look.nose && ring(look.nose),
      parts: look.parts.map(place),
      hands: look.hands.map(place),
    };
  }

  // The edges of the eyes, and of nose and mouth, asked at the same time. What
  // is left out there stays as it was first seen.
  async function closeUps(rough: FoundParts): Promise<FoundParts> {
    const { what, head } = rough;
    const frameOf = (boxes: Box[]) => {
      const all = union(boxes);
      return around(all, Math.max(1.5 * long(all), 0.3 * long(head)));
    };
    const eyes = async () => {
      const boxes = rough.eyes.map(boxAround);
      if (boxes.length === 0) return null;
      const frame = frameOf(boxes);
      const answer = await send(
        { step: "eyes", what, eyes: boxes.length > 1 ? 2 : 1 },
        lookSheet(photo, frame),
      );
      const near = boxes.map((box) => moveBox(box, toSheet(frame)));
      return readEyes(answer, near).map((ring, i) =>
        ring ? drawn(ring, frame) : rough.eyes[i]!,
      );
    };
    const low = async () => {
      const parts = (["nose", "mouth"] as const).filter((name) => rough[name]);
      if (parts.length === 0) return null;
      const boxes = { mouth: null, nose: null } as Record<
        "mouth" | "nose",
        Box | null
      >;
      for (const name of parts) boxes[name] = boxAround(rough[name]!);
      const frame = frameOf(parts.map((name) => boxes[name]!));
      const answer = await send(
        { step: "mouth", what, parts },
        lookSheet(photo, frame),
      );
      const near = (box: Box | null) => box && moveBox(box, toSheet(frame));
      const read = readMouth(answer, {
        mouth: near(boxes.mouth),
        nose: near(boxes.nose),
      });
      const kept = (name: "mouth" | "nose") => {
        const ring = read[name];
        if (ring === undefined) return rough[name];
        return ring && drawn(ring, frame);
      };
      return { mouth: kept("mouth"), nose: kept("nose") };
    };
    const [seen, under] = await Promise.all([
      eyes().catch(() => null),
      low().catch(() => null),
    ]);
    return { ...rough, ...(seen && { eyes: seen }), ...under };
  }

  // The marks drawn on the face, for the model to correct.
  async function checked(found: FoundParts): Promise<FoundParts | null> {
    const marks = PARTS.flatMap((part) => {
      const ring = ringOf(found, part);
      return ring ? [{ part, tag: TAGS[part], ring }] : [];
    });
    if (marks.length === 0) return null;
    const all = union(marks.map(({ ring }) => boxAround(ring)));
    const frame = around(
      all,
      Math.max(1.4 * long(all), 0.5 * long(found.head)),
    );
    const answer = await send(
      {
        step: "check",
        what: found.what,
        marks: marks.map(({ tag }) => tag),
      },
      marksSheet(photo, frame, marks),
    );
    const boxes = marks.map(({ tag, ring }) => ({
      tag,
      box: moveBox(boxAround(ring), toSheet(frame)),
    }));
    return corrected(found, readCheck(answer, boxes), frame);
  }

  // Each eye at least twice as large again. What comes back must still be the
  // same eye: a shape elsewhere is not a finer answer.
  async function finer(found: FoundParts): Promise<FoundParts | null> {
    const boxes = found.eyes.map(boxAround);
    if (boxes.length === 0) return null;
    const pair = boxes.length > 1;
    // What of the photo would be on all of the sheet around each eye. Of two,
    // only half of it shows: the first one's in the upper half of the picture,
    // the second one's in the lower.
    const pieces = boxes.map((box): Frame => {
      const side = 2 * Math.max(wide(box), (pair ? 2 : 1) * tall(box));
      const [x, y] = middle(box);
      return { x: x - side / 2, y: y - side / (pair ? 4 : 2), side };
    });
    const frames = pieces.map((piece, i) =>
      i === 0 ? piece : { ...piece, y: piece.y - piece.side / 2 },
    );
    const [upper, lower] = pieces;
    const answer = await send(
      { step: "fine", what: found.what, eyes: pair ? 2 : 1 },
      lower ? pairSheet(photo, upper!, lower) : lookSheet(photo, upper!),
    );
    const near = boxes.map((box, i) => moveBox(box, toSheet(frames[i]!)));
    const rings = readFine(answer, near).map(
      (ring, i) => ring && drawn(ring, frames[i]!),
    );
    const eyes = found.eyes.map((eye, i) => {
      const next = rings[i];
      const same = next && shared(boxAround(next), boxes[i]!) >= 0.35;
      return same ? next : eye;
    });
    return { ...found, eyes };
  }
}

// Gives up on a request as soon as the signal says so, also on one that doesn't
// listen to it. What it answers after that goes nowhere.
function unlessStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(new NoAnswer("failed"));
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", stop);
    });
  });
}

const drawn = (ring: Point[], frame: Frame) =>
  curveThrough(ring).map(fromSheet(frame));

// How far the middles of two boxes are from each other, in their own size.
function apart(a: Box, b: Box) {
  const [ax, ay] = middle(a);
  const [bx, by] = middle(b);
  return (2 * Math.hypot(ax - bx, ay - by)) / (long(a) + long(b));
}

function corrected(
  found: FoundParts,
  { verdicts, missing }: Checked,
  frame: Frame,
): FoundParts {
  const after = (part: PartName) => {
    const old = ringOf(found, part) ?? null;
    const verdict = verdicts.get(TAGS[part]);
    if (!old || !verdict || verdict.right) return old;
    // Taking a part away needs two who say so.
    if (!verdict.ring) return found.doubts.includes(part) ? null : old;
    const next = drawn(verdict.ring, frame);
    return shared(boxAround(next), boxAround(old)) >= SAME ? old : next;
  };
  const eyes = [after("eye0"), after("eye1")].filter((ring) => ring !== null);
  const low = { mouth: after("mouth"), nose: after("nose") };
  for (const { part, ring } of missing) {
    const next = drawn(ring, frame);
    if (part !== "eye") low[part] ??= next;
    else if (
      eyes.length < 2 &&
      eyes.every((eye) => shared(boxAround(next), boxAround(eye)) < 0.1)
    ) {
      eyes.push(next);
    }
  }
  const across = (ring: Point[]) => middle(boxAround(ring))[0];
  return {
    ...found,
    ...low,
    eyes: eyes.length ? eyes.sort((a, b) => across(a) - across(b)) : found.eyes,
  };
}

// What was found, as the rig of the square that is kept. Eyes, mouth and nose
// keep the outlines the model drew; fitAll then only fits ears, hair and hands.
export function rigOf(found: FoundParts, frame: Frame): AvatarRig {
  const put = ([x, y]: Point): Point => [
    (x - frame.x) / frame.side,
    (y - frame.y) / frame.side,
  ];
  const ovalOf = (box: Box) => {
    const [cx, cy] = put(middle(box));
    const [rx, ry] = [wide(box), tall(box)].map((v) => v / 2 / frame.side);
    return { cx, cy, rx: rx!, ry: ry! };
  };
  const outlined = (ring: Point[]) => ({
    ...ovalOf(boxAround(ring)),
    outline: [ring.flatMap(put)],
  });
  const sway = ({ name, box, joint }: SwingingPart) => {
    const [ax, ay] = put(joint ?? middle(box));
    return { label: name, ...ovalOf(box), ax, ay };
  };
  return fitRig({
    head: ovalOf(found.head),
    eyes: found.eyes.map(outlined),
    mouth: found.mouth && outlined(found.mouth),
    nose: found.nose && outlined(found.nose),
    sways: [
      ...found.parts.map(sway),
      ...found.hands.map((hand) => ({ ...sway(hand), hand: true })),
    ],
    energy: 1,
  });
}
