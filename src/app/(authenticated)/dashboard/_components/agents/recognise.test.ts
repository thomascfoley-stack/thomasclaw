import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JSONValue } from "ai";
import type { ReadAvatarPartInput } from "~/server/api/routers/trustclaw/readAvatarPart.schema";
import type { Frame } from "./avatar-frame";
import type { Photo } from "./avatar-upload";

// A picture stands for itself here: what it shows, as text.
interface Shown {
  frames: Frame[];
  marks?: { tag: string }[];
}
vi.mock("./recognise-sheets", () => ({
  lookSheet: (_: Photo, frame: Frame) => JSON.stringify({ frames: [frame] }),
  pairSheet: (_: Photo, upper: Frame, lower: Frame) =>
    JSON.stringify({ frames: [upper, lower] }),
  marksSheet: (_: Photo, frame: Frame, marks: { tag: string }[]) =>
    JSON.stringify({ frames: [frame], marks }),
  pixelsOf: (_: Photo, frame: Frame, side: number) => drawn(frame, side),
}));

import { NoAnswer, recognise, rigOf, type Ask } from "./recognise";
import { boxAround, long, middle, type Box } from "./recognise-shapes";

const photo = { width: 1200, height: 1000 } as Photo;

// Middle and radii of every part, in the photo's pixels.
type Oval = [number, number, number, number];
interface Face {
  head: Oval;
  eyes: Oval[];
  mouth: Oval | null;
  nose: Oval | null;
}
const FACE: Face = {
  head: [600, 450, 250, 320],
  eyes: [
    [500, 400, 40, 20],
    [700, 400, 40, 20],
  ],
  mouth: [600, 620, 80, 25],
  nose: [600, 510, 40, 30],
};
let face = FACE;

// Dark parts on a light ground.
function drawn({ x, y, side }: Frame, pixels: number) {
  const parts = [...face.eyes, face.mouth, face.nose].filter((p) => p !== null);
  const data = new Uint8ClampedArray(4 * pixels * pixels).fill(255);
  for (let i = 0; i < pixels * pixels; i += 1) {
    const px = x + ((i % pixels) * side) / pixels;
    const py = y + (Math.floor(i / pixels) * side) / pixels;
    const inside = parts.some(
      ([cx, cy, rx, ry]) => ((px - cx) / rx) ** 2 + ((py - cy) / ry) ** 2 < 1,
    );
    if (inside) data.fill(0, 4 * i, 4 * i + 3);
  }
  return { data };
}

const inSheet = ([cx, cy, rx, ry]: Oval, { x, y, side }: Frame): Oval => [
  ((cx - x) * 1000) / side,
  ((cy - y) * 1000) / side,
  (rx * 1000) / side,
  (ry * 1000) / side,
];
const box = (oval: Oval | null, frame: Frame) => {
  if (!oval) return null;
  const [cx, cy, rx, ry] = inSheet(oval, frame);
  return { left: cx - rx, top: cy - ry, right: cx + rx, bottom: cy + ry };
};
const points = (oval: Oval | null, frame: Frame, down = 0) => {
  if (!oval) return null;
  const [cx, cy, rx, ry] = inSheet(oval, frame);
  return Array.from({ length: 12 }, (_, i) => {
    const turn = (Math.PI * i) / 6;
    return [cx + rx * Math.cos(turn), cy + ry * Math.sin(turn) + down];
  });
};

type Step = ReadAvatarPartInput["part"]["step"];
const right: Record<Step, (shown: Shown) => JSONValue> = {
  look: ({ frames: [frame] }) => ({
    hasFace: true,
    what: "a bear",
    head: box(face.head, frame!),
    eyes: face.eyes.map((eye) => box(eye, frame!)),
    mouth: box(face.mouth, frame!),
    nose: box(face.nose, frame!),
    parts: [],
    hands: [],
  }),
  eyes: ({ frames: [frame] }) => ({
    eyes: face.eyes.map((eye) => ({ seen: true, points: points(eye, frame!) })),
  }),
  mouth: ({ frames: [frame] }) => ({
    mouth: points(face.mouth, frame!),
    nose: points(face.nose, frame!),
  }),
  fine: ({ frames }) => ({
    eyes: face.eyes.map((eye, i) => ({
      seen: true,
      points: points(eye, frames[i]!, 500 * i),
    })),
  }),
  check: ({ marks }) => ({
    marks: marks!.map(({ tag }) => ({ tag, right: true, gone: false })),
    missing: [],
  }),
};

const never = () => new Promise<never>(() => undefined);
const answered = (answer: JSONValue) => ({
  state: "answered" as const,
  answer,
  otherModel: null,
});
// A model that knows the face, except where the test says otherwise.
function model(
  other: Partial<
    Record<Step, (shown: Shown) => JSONValue | Error | Promise<JSONValue>>
  > = {},
) {
  return vi.fn<Ask>(async ({ image, part: { step } }) => {
    const answer = await (other[step] ?? right[step])(
      JSON.parse(image) as Shown,
    );
    if (answer instanceof Error) throw answer;
    return answered(answer);
  });
}
const steps = (ask: ReturnType<typeof model>) =>
  ask.mock.calls.map(([{ part }]) => part.step);

const off = (around: Box | null, [cx, cy]: Oval) => {
  if (!around) return Infinity;
  const [x, y] = middle(around);
  return Math.hypot(x - cx, y - cy);
};
const ringsOf = (found: Awaited<ReturnType<typeof recognise>>) => ({
  eyes: found!.eyes.map(boxAround),
  mouth: found!.mouth && boxAround(found!.mouth),
  nose: found!.nose && boxAround(found!.nose),
});
const expectFace = (found: Awaited<ReturnType<typeof recognise>>) => {
  const rings = ringsOf(found);
  expect(rings.eyes).toHaveLength(2);
  expect(off(rings.eyes[0]!, FACE.eyes[0]!)).toBeLessThan(3);
  expect(off(rings.eyes[1]!, FACE.eyes[1]!)).toBeLessThan(3);
  expect(off(rings.mouth, FACE.mouth!)).toBeLessThan(3);
  expect(off(rings.nose, FACE.nose!)).toBeLessThan(3);
};

beforeEach(() => {
  face = FACE;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});
afterEach(() => {
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
});

describe("a face that is found", () => {
  it("takes three looks, and one more at each eye", async () => {
    const ask = model();
    const stages: unknown[] = [];
    const found = await recognise(photo, ask, {
      onStage: (stage) => stages.push(structuredClone(stage)),
    });
    expect(steps(ask)).toEqual(["look", "eyes", "mouth", "fine"]);
    expectFace(found);
    expect(found).toMatchObject({
      what: "a bear",
      doubts: [],
    });
    expect(stages).toHaveLength(2);
    expect(ask.mock.calls[1]![0].part).toEqual({
      step: "eyes",
      what: "a bear",
      eyes: 2,
    });
  });

  it("checks the marks instead when something is odd", async () => {
    const low: Oval = [600, 720, 80, 25];
    const ask = model({
      // The chin for the mouth, in both looks.
      look: (shown) => ({
        ...(right.look(shown) as object),
        mouth: box(low, shown.frames[0]!),
      }),
      mouth: ({ frames: [frame] }) => ({
        mouth: points(low, frame!),
        nose: points(FACE.nose, frame!),
      }),
      check: ({ frames: [frame], marks }) => ({
        marks: marks!.map(({ tag }) =>
          tag === "M"
            ? { tag, right: false, points: points(FACE.mouth, frame!) }
            : { tag, right: true },
        ),
        missing: [],
      }),
    });
    const doubted: string[][] = [];
    const found = await recognise(photo, ask, {
      onStage: ({ doubts }) => doubted.push(doubts),
    });
    expect(steps(ask)).toEqual(["look", "eyes", "mouth", "check"]);
    expect(doubted).toEqual([[], ["mouth"]]);
    expectFace(found);
    expect(found!.doubts).toEqual([]);
  });

  it("looks nearer at a small head, with four requests in all", async () => {
    const small = ([x, y, rx, ry]: Oval): Oval => [
      x / 5,
      y / 5,
      rx / 5,
      ry / 5,
    ];
    face = {
      head: small(FACE.head),
      eyes: FACE.eyes.map(small),
      mouth: small(FACE.mouth!),
      nose: small(FACE.nose!),
    };
    const ask = model();
    const found = await recognise(photo, ask);
    expect(steps(ask)).toEqual(["look", "look", "eyes", "mouth"]);
    expect(off(ringsOf(found).mouth, face.mouth!)).toBeLessThan(1);

    // Also when the first look had to be repeated.
    let looks = 0;
    const slip = model({
      look: (shown) => (looks++ ? right.look(shown) : "Let me see"),
    });
    await recognise(photo, slip);
    expect(steps(slip)).toEqual(["look", "look", "eyes", "mouth"]);
  });

  it("asks only for what is there", async () => {
    face = { ...FACE, eyes: [FACE.eyes[0]!], mouth: null, nose: null };
    const ask = model();
    const found = await recognise(photo, ask);
    expect(steps(ask)).toEqual(["look", "eyes", "fine"]);
    expect(ask.mock.calls.at(-1)![0].part).toMatchObject({ eyes: 1 });
    expect(found).toMatchObject({ mouth: null, nose: null });
  });
});

describe("a step that goes wrong", () => {
  it("keeps the first marks of a close-up that failed", async () => {
    const ask = model({ eyes: () => new Error("offline") });
    expectFace(await recognise(photo, ask));
    const both = model({
      eyes: () => "I can't",
      mouth: () => new Error("offline"),
      fine: () => new Error("offline"),
      check: () => new Error("offline"),
    });
    expectFace(await recognise(photo, both));
  });

  it("keeps the doubts when the last look fails", async () => {
    const aside: Oval = [480, 620, 80, 25];
    const ask = model({
      look: (shown) => ({
        ...(right.look(shown) as object),
        mouth: box(aside, shown.frames[0]!),
      }),
      check: () => new Error("offline"),
    });
    // The close-up has the mouth elsewhere than the first look.
    const found = await recognise(photo, ask);
    expect(steps(ask).at(-1)).toBe("check");
    expect(found!.doubts).toEqual(["mouth"]);
  });

  it("doesn't take another shape for a finer eye", async () => {
    for (const points of [
      // Elsewhere, and only a corner of the eye.
      [100, 100, 300, 200],
      [250, 125, 500, 250],
    ]) {
      const ask = model({ fine: () => ({ eyes: [{ points }, {}] }) });
      expectFace(await recognise(photo, ask));
    }
  });

  it("takes a part away only when it was in doubt before", async () => {
    const gone = model({
      eyes: ({ frames: [frame] }) => ({
        // The left eye's mark is on nothing.
        eyes: [[500, 350, 40, 20] as Oval, FACE.eyes[1]!].map((eye) => ({
          points: points(eye, frame!),
        })),
      }),
      check: ({ marks }) => ({
        marks: marks!.map(({ tag }) => ({ tag, gone: true })),
      }),
    });
    const { eyes, mouth, nose } = ringsOf(await recognise(photo, gone));
    expect(eyes).toHaveLength(1);
    expect(off(eyes[0]!, FACE.eyes[1]!)).toBeLessThan(3);
    expect(mouth && nose).toBeTruthy();
  });
});

describe("nothing found", () => {
  it("is null when there is no face", async () => {
    const ask = model({ look: () => ({ hasFace: false }) });
    const onStage = vi.fn();
    await expect(recognise(photo, ask, { onStage })).resolves.toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(onStage).not.toHaveBeenCalled();
  });

  it.each(["needsKey", "cantSee", "failed"] as const)(
    "says why when the model is no help: %s",
    async (state) => {
      const ask = vi.fn<Ask>(async () => ({ state, otherModel: null }));
      await expect(recognise(photo, ask)).rejects.toMatchObject({
        name: "NoAnswer",
        state,
      });
      expect(ask).toHaveBeenCalledTimes(1);
    },
  );

  it("is a failure, not a missing face, when nothing can be read", async () => {
    const ask = model({ look: () => "What a lovely picture!" });
    await expect(recognise(photo, ask)).rejects.toEqual(new NoAnswer("failed"));
    expect(ask).toHaveBeenCalledTimes(2);
    const offline = model({ look: () => new Error("offline") });
    await expect(recognise(photo, offline)).rejects.toEqual(
      new NoAnswer("failed"),
    );
  });
});

describe("time", () => {
  const after = (ms: number, answer: JSONValue) =>
    new Promise<JSONValue>((resolve) => {
      setTimeout(() => resolve(answer), ms);
    });

  it("gives up after ten seconds without a first look", async () => {
    const ask = model({ look: never });
    const result = recognise(photo, ask).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(ask.mock.calls[0]![1].aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toEqual(new NoAnswer("failed"));
    expect(ask.mock.calls[0]![1].aborted).toBe(true);
  });

  it("keeps what it has when a close-up takes too long", async () => {
    const ask = model({ eyes: never });
    const result = recognise(photo, ask);
    await vi.advanceTimersByTimeAsync(10_000);
    expectFace(await result);
    expect(steps(ask)).toEqual(["look", "eyes", "mouth"]);
  });

  it("leaves out the last look when there is no time for it", async () => {
    const ask = model({ look: (shown) => after(7_600, right.look(shown)) });
    const result = recognise(photo, ask);
    await vi.advanceTimersByTimeAsync(7_600);
    expectFace(await result);
    expect(steps(ask)).toEqual(["look", "eyes", "mouth"]);
  });

  it("doesn't repeat a first look that took long", async () => {
    const ask = model({ look: () => after(4_100, "Hm") });
    const result = recognise(photo, ask).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(4_100);
    await expect(result).resolves.toEqual(new NoAnswer("failed"));
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe("a request that is called off", () => {
  it("doesn't begin when it already was", async () => {
    const ask = model();
    const signal = AbortSignal.abort();
    await expect(recognise(photo, ask, { signal })).rejects.toBe(signal.reason);
    expect(ask).not.toHaveBeenCalled();
  });

  it.each(["look", "eyes", "fine"] as const)(
    "changes nothing afterwards, also when the answer still comes: %s",
    async (step) => {
      let late: (answer: JSONValue) => void = () => undefined;
      let shown: Shown | undefined;
      const ask = model({
        [step]: (what: Shown) => {
          shown = what;
          return new Promise<JSONValue>((resolve) => {
            late = resolve;
          });
        },
      });
      const onStage = vi.fn();
      const stop = new AbortController();
      const result = recognise(photo, ask, { onStage, signal: stop.signal });
      const end = expect(result).rejects.toBe("changed my mind");
      await vi.waitFor(() => expect(shown).toBeDefined());
      const [asked, stages] = [
        ask.mock.calls.length,
        onStage.mock.calls.length,
      ];

      stop.abort("changed my mind");
      await end;
      expect(ask.mock.calls.every(([, signal]) => signal.aborted)).toBe(true);
      late(right[step](shown!));
      await vi.advanceTimersByTimeAsync(20_000);
      expect(ask).toHaveBeenCalledTimes(asked);
      expect(onStage).toHaveBeenCalledTimes(stages);
    },
  );

  it("stops when what is shown leads to it", async () => {
    const ask = model();
    const stop = new AbortController();
    const onStage = vi.fn(() => stop.abort("enough"));
    await expect(
      recognise(photo, ask, { onStage, signal: stop.signal }),
    ).rejects.toBe("enough");
    expect(onStage).toHaveBeenCalledTimes(1);
    expect(steps(ask)).toEqual(["look"]);
  });
});

describe("rigOf", () => {
  it("puts the marks in the square that is kept", async () => {
    const found = await recognise(photo, model());
    const frame: Frame = { x: 200, y: 100, side: 800 };
    const rig = rigOf(
      {
        ...found!,
        parts: [{ name: "Left ear", box: [300, 120, 400, 200], joint: null }],
        hands: [{ name: "Hand", box: [800, 700, 900, 800], joint: [850, 800] }],
      },
      frame,
    );
    expect(rig.eyes).toHaveLength(2);
    expect(rig.eyes[0]!.cx).toBeCloseTo((500 - 200) / 800, 2);
    expect(rig.mouth!.cy).toBeCloseTo((620 - 100) / 800, 2);
    expect(rig.head.rx).toBeCloseTo(250 / 800, 2);
    expect(rig.sways).toMatchObject([
      { label: "Left ear", ax: 0.1875 },
      { label: "Hand", hand: true, ay: 0.875 },
    ]);
  });

  it("keeps an outline whole, however many points it has", async () => {
    const ring = Array.from({ length: 100 }, (_, i) => {
      const turn = (Math.PI * i) / 50;
      return [500 + 40 * Math.cos(turn), 400 + 20 * Math.sin(turn)];
    });
    const ask = model({
      fine: ({ frames }) => ({
        eyes: frames.map(({ x, y, side }, i) => ({
          points: ring.map(([px, py]) => [
            ((px! + 200 * i - x) * 1000) / side,
            ((py! - y) * 1000) / side + 500 * i,
          ]),
        })),
      }),
    });
    const found = await recognise(photo, ask);
    const rig = rigOf(found!, { x: 0, y: 0, side: 1200 });
    const outline = rig.eyes[0]!.outline![0]!;
    const ys = outline.filter((_, i) => i % 2 === 1).map((y) => y * 1200);
    // Cut off at its 200th point, it would miss its last quarter.
    expect(Math.min(...ys)).toBeLessThan(381);
    expect(Math.max(...ys)).toBeGreaterThan(419);
    expect(long(boxAround(found!.eyes[0]!))).toBeCloseTo(80, 0);
  });
});
