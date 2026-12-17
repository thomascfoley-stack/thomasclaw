import { describe, expect, it } from "vitest";
import {
  readCheck,
  readEyes,
  readFine,
  readLook,
  readMouth,
  type Look,
} from "./recognise-answers";
import { boxAround, middle, type Box, type Point } from "./recognise-shapes";

type Four = [number, number, number, number];
const sides = ([left, top, right, bottom]: Four) => ({
  left,
  top,
  right,
  bottom,
});
const HEAD: Four = [200, 100, 800, 850];
const LEFT: Four = [320, 380, 420, 440];
const RIGHT: Four = [580, 380, 680, 440];
const MOUTH: Four = [400, 650, 600, 720];
const NOSE: Four = [450, 520, 550, 600];
const EAR: Four = [210, 60, 330, 260];

const look = {
  hasFace: true,
  what: "a dog",
  head: sides(HEAD),
  eyes: [sides(LEFT), sides(RIGHT)],
  mouth: sides(MOUTH),
  nose: sides(NOSE),
  parts: [{ name: "Left ear", ...sides(EAR), jointX: 300, jointY: 250 }],
  hands: [],
};
const text = JSON.stringify(look);

const seen = (answer: Parameters<typeof readLook>[0]): Look => {
  const read = readLook(answer);
  if (!read || read === "none") throw new Error("nothing was read");
  return read;
};
const near = (box: Box | null | undefined, want: Four) => {
  expect(box).toBeTruthy();
  want.forEach((v, i) => expect(Math.abs(box![i]! - v)).toBeLessThan(2));
};
const expectFace = (read: Look) => {
  near(read.head, HEAD);
  expect(read.eyes).toHaveLength(2);
  near(read.eyes[0], LEFT);
  near(read.eyes[1], RIGHT);
  near(read.mouth, MOUTH);
  near(read.nose, NOSE);
};

const oval = (cx: number, cy: number, rx = 50, ry = 30, count = 12) =>
  Array.from({ length: count }, (_, i): Point => {
    const turn = (2 * Math.PI * i) / count;
    return [
      Math.round(cx + rx * Math.cos(turn)),
      Math.round(cy + ry * Math.sin(turn)),
    ];
  });
const pairs = (points: Point[]) =>
  points.map(([x, y]) => `${x},${y}`).join(" ");
const at = (ring: Point[] | null | undefined) =>
  ring ? middle(boxAround(ring)).map(Math.round) : ring;

describe("readLook", () => {
  const google = ([a, b, c, d]: Four) => [b, a, d, c];
  const scaled = (by: number) => {
    const box = (four: Four) => sides(four.map((v) => v * by) as Four);
    return {
      ...look,
      head: box(HEAD),
      eyes: [box(LEFT), box(RIGHT)],
      mouth: box(MOUTH),
      nose: box(NOSE),
      parts: [],
    };
  };
  const sized = ([a, b, c, d]: Four) => ({
    x: a,
    y: b,
    width: c - a,
    height: d - b,
  });

  it.each([
    ["the form asked for", look],
    ["text", text],
    ["text in a fence", `Here is the face:\n\`\`\`json\n${text}\n\`\`\`\nBye!`],
    ["thinking before it", `<think>{left: maybe 10}</think>\n${text}`],
    ["a comma too many", text.replace(/\}$/, ",}")],
    ["Python", text.replaceAll('"', "'").replace("true", "True")],
    ["names without quotes", text.replace(/"(\w+)":/g, "$1:")],
    ["cut off in its last part", text.slice(0, text.indexOf('"parts"') + 20)],
    ["put in something else", { face: look }],
    ["fractions", scaled(0.001)],
    ["percent", scaled(0.1)],
    [
      "corner and size",
      {
        ...look,
        head: sized(HEAD),
        eyes: [sized(LEFT), sized(RIGHT)],
        mouth: sized(MOUTH),
        nose: sized(NOSE),
      },
    ],
    [
      "lists of numbers",
      { head: HEAD, eyes: [LEFT, RIGHT], mouth: MOUTH, nose: NOSE },
    ],
    [
      "lists of numbers with y first",
      {
        head: google(HEAD),
        eyes: [google(LEFT), google(RIGHT)],
        mouth: google(MOUTH),
        nose: google(NOSE),
      },
    ],
    [
      "labelled boxes",
      [
        { label: "head", box_2d: google(HEAD) },
        { label: "right eye", box_2d: google(RIGHT) },
        { label: "left eye", box_2d: google(LEFT) },
        { label: "left eyebrow", box_2d: [340, 320, 360, 420] },
        { label: "mouth", box_2d: google(MOUTH) },
        { label: "nose", box_2d: google(NOSE) },
      ],
    ],
    [
      "eyes by name, the right one first",
      {
        ...look,
        eyes: { right_eye: sides(RIGHT), left_eye: sides(LEFT) },
      },
    ],
  ])("reads %s", (_, answer) => {
    expectFace(seen(answer));
  });

  it("reads what sways, and where it is attached", () => {
    const [ear] = seen(look).parts;
    expect(ear).toMatchObject({ name: "Left ear", joint: [300, 250] });
    near(ear?.box, EAR);
  });

  it("tells no face from an answer it can't read", () => {
    expect(readLook({ ...look, hasFace: false })).toBe("none");
    for (const answer of [
      "I can't help with pictures of people.",
      "",
      "{",
      null,
      {},
      [],
      [1, 2, 3],
      { head: null, eyes: [], mouth: null },
    ]) {
      expect(readLook(answer)).toBeNull();
    }
  });

  it("works out a head that is missing or has no size", () => {
    const point = { left: 500, top: 500, right: 500, bottom: 500 };
    for (const head of [null, point, "somewhere", { box_2d: ["a", "b"] }]) {
      const box = seen({ ...look, head }).head;
      expect(box[0]).toBeLessThan(LEFT[0]);
      expect(box[2]).toBeGreaterThan(RIGHT[2]);
      expect(box.every(Number.isFinite)).toBe(true);
    }
    expect(readLook({ ...look, head: point, eyes: [] })).toBeNull();
  });

  it("keeps two eyes: none twice, none off the face, the alike ones", () => {
    const eyes = (...list: Four[]) =>
      seen({ ...look, eyes: list.map(sides) }).eyes;
    expect(eyes(LEFT, RIGHT, LEFT)).toHaveLength(2);
    expect(eyes([5, 5, 30, 20], RIGHT, LEFT)).toEqual([LEFT, RIGHT]);
    expect(eyes([350, 480, 360, 486], RIGHT, LEFT)).toEqual([LEFT, RIGHT]);
    expect(eyes(RIGHT)).toEqual([RIGHT]);
  });

  it("stays within the picture, and keeps names short", () => {
    const read = seen({
      ...look,
      what: "x".repeat(500),
      head: { left: -80, top: 100, right: 800, bottom: 5000 },
      hands: [{ name: "y".repeat(500), ...sides(EAR) }],
    });
    expect(read.head).toEqual([0, 100, 800, 1000]);
    expect(read.what).toHaveLength(120);
    expect(read.hands[0]?.name).toHaveLength(24);
    expect(read.hands[0]?.joint).toBeNull();
  });
});

describe("readEyes", () => {
  const eyes: Box[] = [LEFT, RIGHT];
  const [left, right] = [oval(370, 410), oval(630, 410)];

  it.each([
    ["text", pairs(left), pairs(right)],
    ["pairs", left, right],
    ["one long list", left.flat(), right.flat()],
    [
      "objects",
      left.map(([x, y]) => ({ x, y })),
      right.map(([x, y]) => ({ x, y })),
    ],
    ["y first", left.map(([x, y]) => [y, x]), right.map(([x, y]) => [y, x])],
    [
      "fractions",
      left.map(([x, y]) => [x / 1000, y / 1000]),
      right.map(([x, y]) => [x / 1000, y / 1000]),
    ],
  ])("reads points as %s", (_, a, b) => {
    const answer = { eyes: [{ points: a }, { points: b }] };
    const rings = readEyes(answer, eyes);
    expect(rings.map(at)).toEqual([
      [370, 410],
      [630, 410],
    ]);
    expect(rings[0]!.length).toBeGreaterThan(8);
  });

  it("matches each eye by where it is", () => {
    const both = { eyes: [{ points: right }, { points: left }] };
    expect(readEyes(both, eyes).map(at)).toEqual([
      [370, 410],
      [630, 410],
    ]);
    const one = { eyes: [{ seen: true, points: pairs(right) }] };
    expect(readEyes(one, eyes).map(at)).toEqual([null, [630, 410]]);
    const hidden = { eyes: [{ points: left }, { seen: false, points: "" }] };
    expect(readEyes(hidden, eyes).map(at)).toEqual([[370, 410], null]);
  });

  it("drops what is nowhere near, or can't be read", () => {
    const far = { eyes: [{ points: oval(370, 950) }] };
    expect(readEyes(far, eyes)).toEqual([null, null]);
    for (const answer of [null, "", "no eyes here", {}, { eyes: null }, [1]]) {
      expect(readEyes(answer, eyes)).toEqual([null, null]);
    }
  });

  it("puts points that cross into order, and thins out very many", () => {
    const [a, b, ...rest] = left;
    const crossed = { eyes: [{ points: [b!, a!, ...rest] }] };
    const [ring] = readEyes(crossed, [LEFT]);
    const turns = ring!.map(([x, y]) => Math.atan2(y - 410, x - 370));
    const drops = turns.filter((turn, i) => turn < turns.at(i - 1)!);
    expect(drops).toHaveLength(1);

    const many = { eyes: [{ points: oval(370, 410, 50, 30, 20_000) }] };
    const thin = readEyes(many, [LEFT])[0]!;
    expect(thin.length).toBeLessThanOrEqual(100);
    expect(at(thin)).toEqual([370, 410]);
  });

  it("takes a box for the oval in it", () => {
    const [ring] = readEyes({ eyes: [{ points: LEFT }] }, [LEFT]);
    expect(ring).toHaveLength(16);
    near(boxAround(ring!), LEFT);
  });
});

describe("readFine", () => {
  const halves: Box[] = [
    [450, 220, 550, 280],
    [450, 720, 550, 780],
  ];

  it("finds each eye in its own half", () => {
    const right = { eyes: [{ points: oval(500, 250) }] as object[] };
    right.eyes.push({ points: oval(500, 750) });
    // The lower one counted from the top of its own half.
    const own = {
      eyes: [{ points: oval(500, 250) }, { points: oval(500, 250) }],
    };
    for (const answer of [right, own]) {
      expect(readFine(answer as typeof own, halves).map(at)).toEqual([
        [500, 250],
        [500, 750],
      ]);
    }
  });

  it("has nothing for an eye that isn't where it was", () => {
    const answer = { eyes: [{ points: oval(500, 250) }, { points: "" }] };
    expect(readFine(answer, halves).map(at)).toEqual([[500, 250], null]);
    expect(readFine("sorry", halves)).toEqual([null, null]);
  });
});

describe("readMouth", () => {
  const before = { mouth: MOUTH, nose: NOSE };

  it("tells gone from not mentioned and from unreadable", () => {
    const mouth = pairs(oval(500, 680, 100, 35));
    expect(readMouth({ mouth, nose: null }, before).nose).toBeNull();
    expect(at(readMouth({ mouth, nose: null }, before).mouth)).toEqual([
      500, 680,
    ]);
    expect(readMouth({ mouth }, before).nose).toBeUndefined();
    expect(readMouth({ mouth: "can't say" }, before).mouth).toBeUndefined();
    expect(readMouth("no", before)).toEqual({});
  });
});

describe("readCheck", () => {
  const marks = [
    { tag: "1", box: LEFT },
    { tag: "M", box: MOUTH },
  ];

  it("reads what is right, what would be, and what is gone", () => {
    const { verdicts } = readCheck(
      {
        marks: [
          { tag: "1", right: true, gone: false, points: null },
          { tag: "m", right: false, gone: false, points: oval(500, 700) },
          { tag: "N", right: true, gone: false, points: null },
        ],
        missing: [],
      },
      marks,
    );
    expect(verdicts.get("1")).toEqual({ right: true });
    expect(verdicts.get("M")).toMatchObject({ right: false });
    // Not a mark that was drawn.
    expect(verdicts.has("N")).toBe(false);
    const gone = readCheck({ marks: { M: { gone: true } } }, marks).verdicts;
    expect(gone.get("M")).toEqual({ right: false, ring: null });
  });

  it("ignores a wrong that doesn't say what is right", () => {
    const answer = { marks: [{ tag: "1", right: false, points: null }] };
    expect(readCheck(answer, marks).verdicts.size).toBe(0);
    expect(readCheck("all fine", marks)).toEqual({
      verdicts: new Map(),
      missing: [],
    });
  });

  it("reads parts without a mark", () => {
    const answer = {
      marks: [],
      missing: [
        { part: "right eye", points: pairs(oval(630, 410)) },
        { part: "hat", points: pairs(oval(500, 60)) },
      ],
    };
    const { missing } = readCheck(answer, marks);
    expect(missing.map(({ part, ring }) => [part, at(ring)])).toEqual([
      ["eye", [630, 410]],
    ]);
  });
});
