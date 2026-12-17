import { MARKS, type AvatarPart } from "./readAvatarPart.schema";

// What a model is asked about a face, word for word. Every picture it gets is
// 1000 pixels square with lines drawn over it (recognise-sheets.ts), and every
// position it gives is in those pixels.

const RULES = `The picture is 1000 pixels wide and 1000 pixels high. x is the distance from its left edge, y the distance from its top edge. The thin lines, one every 100 pixels with its number at the edges, were drawn over it for you to read positions from; they are not part of the picture. Read every position off the nearest lines, to within a few pixels.`;

const LOOK = `This picture is about to become an animated avatar: its eyes will blink and look around, its mouth will smile, its head will turn, its ears and hair will swing, its hands will wave. Find the face of whoever or whatever it shows: a person, an animal, a statue, a cartoon, a robot, a toy, anything with a face. If there are several, take the largest one, and leave everything that belongs to the others out.

${RULES}

Give each part as the box that just holds it: its left, top, right and bottom edge.

- hasFace: false only if nothing in the picture has a face at all.
- what: a few words on who or what it is, which way it faces and what is unusual, such as "cartoon dog, facing left, one eye hidden". Don't say who a person is.
- head: the whole head with its hair, ears and hat, down to the chin. Not what hangs or sticks out of it, such as a ponytail, an antenna or a horn, and not the neck.
- eyes: each eye that can be seen, the one further left in the picture first. Two at most. Side on, there is only one. An eye is the opening between the lids, or the whole white with its iris on a cartoon; not the brow, the lashes or the glasses.
- mouth: the lips with whatever is between them, or just the line of a closed mouth. Null if it can't be seen. A moustache or a beak is not a mouth.
- nose: the tip of the nose with its nostrils; all of it on a cartoon or an animal. Null if there is none.
- parts: up to four things that would swing when the head moves: ears that stand out, a ponytail or braid, long hair on one side, an antenna, a moustache. Not a person's own ears, not short hair, nothing that isn't part of the head. Empty if there are none. jointX and jointY: the point where it is attached.
- hands: up to two hands, front paws or wings, each with as much of its bare arm as shows. Only if the hand, paw or wing itself can be seen: not for an arm whose hand is outside the picture, and not for a foot. Empty if there are none. jointX and jointY: where that arm goes into the sleeve or the body.`;

const POLYGON = `in order, going round once. Write them as in the points of an SVG polygon: "x,y x,y x,y".`;

const EYE_EDGE = `- The edge is where the eye itself ends: along both lids, from corner to corner. Inside are the white and the iris. Outside are the lashes, the lids, the brow and the frame of glasses.
- On a cartoon it is the whole white with everything on it, or the whole dark shape if there is no white, without the line drawn around it.
- A closed eye, or one that is only a line or a dot: go around that line or dot, closely.
- Where something is in front of the eye (a nose, hair), the edge runs along that thing.
- A slanted eye has slanted points: don't straighten it.
- seen: false if there is no eye there after all; points is then empty.`;

const eyesPrompt = (what: string, pair: boolean) =>
  `This is an enlarged piece of a picture (${what}): the part around the ${pair ? "eyes" : "eye"}. ${pair ? "Each eye" : "The eye"} will be cut out along the edge you give and made to blink, so the edge has to be exact.

${RULES}

For ${pair ? "each eye, the one further left in the picture first" : "the eye"}, give 10 to 16 points along its very edge, ${POLYGON}

${EYE_EDGE}`;

const mouthPrompt = (what: string, parts: string[]) =>
  `This is an enlarged piece of a picture (${what}): the part around the ${["nose", "mouth"].filter((name) => parts.includes(name)).join(" and the ")}. ${parts.length > 1 ? "They" : "It"} will be cut out along the edge you give and moved, so the edge has to be exact.

${RULES}

Give 10 to 18 points along the very edge of each, ${POLYGON}

- mouth: around the outside of both lips, with everything between them. Without lips: around the whole opening with its teeth and tongue, or, if it is only a line, closely around that line. Not the moustache, not the chin. Null if it can't be seen.
- nose: around the tip and both nostrils of a person's nose, not its bridge. All of it on an animal (the bare, dark part) or a cartoon (the whole shape, with the line around it). Null if there is none.`;

const finePrompt = (what: string, pair: boolean) =>
  `${pair ? "These are the two eyes" : "This is the eye"} of the face in a picture (${what}), much enlarged.${pair ? " The upper half of the picture, above the black bar, shows the eye that is further left; the lower half shows the other one. Each is near the middle of its half." : ""} ${pair ? "Each" : "It"} will be cut out along the edge you give and made to blink, so the edge has to be exact.

${RULES}

For ${pair ? "each eye, the upper one first" : "the eye"}, give 12 to 18 points along its very edge, ${POLYGON}${pair ? " The lower eye's points have y between 500 and 1000." : ""}

${EYE_EDGE}`;

function checkPrompt(what: string, tags: (keyof typeof MARKS)[]) {
  const alone = !tags.includes("2");
  const marks = tags.map((tag) => {
    const { colour, name } = MARKS[tag];
    return `- ${tag} (${colour}): the ${tag === "1" && alone ? "eye" : name}`;
  });
  return `This is the face in a picture (${what}), enlarged. The parts that will be animated were marked on it with thin coloured lines, and some of the marks may be wrong: beside the part, too big, too small, or around something else, such as a brow or the frame of glasses.

${marks.join("\n")}

${RULES}

First look at what is really there, then at each mark.
- right: true only if its line runs along the edge of that part all the way round, off by no more than a tenth of the part's size.
- gone: true if there is no such part in the picture at all.
- points: if it isn't right, 10 to 16 points along the very edge of the part, in order, going round once, as in an SVG polygon: "x,y x,y x,y". Null if it is right or gone.

An eye is the opening between the lids, or the whole white with its iris on a cartoon. A mouth is both lips with what is between them, or just its line. A nose is its tip with both nostrils, or all of it on an animal or a cartoon.
- missing: the parts (eye, mouth or nose) that can be seen but have no mark, each with its points. Empty if there are none.`;
}

export function promptFor(part: AvatarPart): string {
  if (part.step === "look") return LOOK;
  const what = part.what || "a face";
  switch (part.step) {
    case "eyes":
      return eyesPrompt(what, part.eyes === 2);
    case "mouth":
      return mouthPrompt(what, part.parts);
    case "check":
      return checkPrompt(what, part.marks);
    case "fine":
      return finePrompt(what, part.eyes === 2);
  }
}
