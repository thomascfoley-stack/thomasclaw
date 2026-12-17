import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RIG, type AvatarRig } from "~/lib/live-avatar/rig";
import {
  findFace,
  lookCloser,
  type MarkedFace,
  type Marks,
} from "./avatar-find-face";
import { isFramed, middleFrame, type Frame } from "./avatar-frame";
import { cutPhoto, loadPicture, type Photo } from "./avatar-upload";
import { findDrawing } from "./find-drawing";
import { findKnownFace } from "./known-face";
import { NoAnswer, recognise, type FoundParts } from "./recognise";
import type * as Recognise from "./recognise";
import { ovalIn, type Box } from "./recognise-shapes";

vi.mock("./avatar-upload", () => ({
  pieceOf: (_: Photo, { side }: Frame) => ({ width: side, height: side }),
  cutPhoto: vi.fn(() => ""),
  loadPicture: vi.fn(() => Promise.resolve(null)),
}));
vi.mock("./known-face", () => ({ findKnownFace: vi.fn() }));
vi.mock("./find-drawing", () => ({ findDrawing: vi.fn() }));
vi.mock("./recognise-sheets", () => ({ lookSheet: () => "" }));
vi.mock("./recognise", async (original) => ({
  ...(await original<object>()),
  recognise: vi.fn(),
}));

const PHOTO = { width: 1600, height: 900 } as Photo;

// Marks that say who made them, around a head at a place in the photo.
const marksBy = (label: string, sure: number, x = 800, y = 450, r = 300) => ({
  sure,
  rigOn: (frame: Frame): AvatarRig => {
    const head = {
      cx: (x - frame.x) / frame.side,
      cy: (y - frame.y) / frame.side,
      rx: r / frame.side,
      ry: r / frame.side,
    };
    const sway = { ...head, label, ax: 0.5, ay: 0.5 };
    return { ...DEFAULT_RIG, head, sways: [sway] };
  },
});

describe("findFace", () => {
  afterEach(() => vi.useRealTimers());

  const from = async (person: number | null, drawing: number | null) => {
    vi.mocked(findKnownFace).mockResolvedValue(
      person === null ? null : marksBy("person", person),
    );
    vi.mocked(findDrawing)
      .mockClear()
      .mockResolvedValue(drawing === null ? null : marksBy("drawing", drawing));
    const { state, rig } = await findFace(PHOTO);
    return [state, rig.sways[0]?.label];
  };

  it("takes the first finder that is sure", async () => {
    expect(await from(0.95, 0.95)).toEqual(["sure", "person"]);
    expect(findDrawing).not.toHaveBeenCalled();
    expect(await from(null, 0.95)).toEqual(["sure", "drawing"]);
    // A drawing of a person, which the one for photos is less good at.
    expect(await from(0.8, 0.95)).toEqual(["sure", "drawing"]);
    expect(await from(0.8, 0.85)).toEqual(["sure", "person"]);
  });

  it("shows the better guess when neither is sure, and none that would mislead", async () => {
    expect(await from(0.5, 0.6)).toEqual(["unsure", "drawing"]);
    expect(await from(0.6, 0.5)).toEqual(["unsure", "person"]);
    // Unsure as it is of an animal, the one for drawings mostly has the place.
    expect(await from(0.15, 0.12)).toEqual(["unsure", "drawing"]);
    expect(await from(0.15, 0.05)).toEqual(["none", "Hair"]);
    expect(await from(null, null)).toEqual(["none", "Hair"]);
    expect(await findFace(PHOTO)).toMatchObject({
      rig: DEFAULT_RIG,
      frame: middleFrame(PHOTO),
    });
  });

  it("puts the square around the head, or stays on the one that was chosen", async () => {
    const small = marksBy("person", 0.95, 1400, 700, 60);
    vi.mocked(findKnownFace).mockResolvedValue(small);
    const { rig, frame } = await findFace(PHOTO);
    expect(isFramed(PHOTO, frame, rig)).toBe(true);
    expect(frame.x + rig.head.cx * frame.side).toBeCloseTo(1400);

    const kept = { x: 1200, y: 500, side: 400 };
    expect((await findFace(PHOTO, kept)).frame).toEqual(kept);
    expect(findKnownFace).toHaveBeenLastCalledWith(PHOTO, kept);

    // The other finder is shown only that square.
    vi.mocked(findKnownFace).mockResolvedValue(null);
    vi.mocked(findDrawing).mockResolvedValue(
      marksBy("drawing", 0.95, 200, 200, 60),
    );
    const drawn = await findFace(PHOTO, kept);
    expect(findDrawing).toHaveBeenLastCalledWith({ width: 400, height: 400 });
    expect(drawn.frame).toEqual(kept);
    expect(drawn.rig.head).toMatchObject({ cx: 0.5, cy: 0.5 });
  });

  it("does without a finder that fails or whose files don't arrive", async () => {
    vi.mocked(findKnownFace).mockRejectedValue(new Error("offline"));
    vi.mocked(findDrawing).mockResolvedValue(marksBy("drawing", 0.6));
    expect((await findFace(PHOTO)).state).toBe("unsure");

    vi.useFakeTimers();
    vi.mocked(findKnownFace).mockReturnValue(new Promise(() => undefined));
    const late = findFace(PHOTO);
    await vi.runAllTimersAsync();
    expect((await late).state).toBe("unsure");
  });

  it("gives both finders ten seconds together, and the second one its turn", async () => {
    vi.useFakeTimers();
    const took = async (person: number, drawing: number) => {
      const after = (wait: number) =>
        new Promise<null>((done) => setTimeout(done, wait, null));
      vi.mocked(findKnownFace).mockImplementation(() => after(person));
      vi.mocked(findDrawing).mockImplementation(() => after(drawing));
      const begun = performance.now();
      const ended = findFace(PHOTO).then(() => performance.now() - begun);
      await vi.runAllTimersAsync();
      return ended;
    };
    expect(await took(60_000, 60_000)).toBe(11_000);
    expect(await took(4_000, 60_000)).toBe(10_000);
    expect(await took(60_000, 900)).toBe(10_900);
  });
});

describe("lookCloser", () => {
  afterEach(() => vi.useRealTimers());

  // What a model marked, in the photo's pixels.
  const box = (x: number, y: number, rx: number, ry = rx): Box => [
    x - rx,
    y - ry,
    x + rx,
    y + ry,
  ];
  const ring = (...at: Parameters<typeof box>) => ovalIn(box(...at), 12);
  const faceAt = (x: number, y: number, r: number): FoundParts => ({
    what: "a bear",
    head: box(x, y, r),
    eyes: [
      ring(x - r / 3, y - r / 5, r / 8),
      ring(x + r / 3, y - r / 5, r / 8),
    ],
    mouth: ring(x, y + r / 2, r / 3, r / 8),
    nose: null,
    parts: [],
    hands: [],
    doubts: ["mouth"],
  });
  const answers = (...stages: FoundParts[]) =>
    vi.mocked(recognise).mockImplementation((_, __, { onStage } = {}) => {
      stages.forEach((stage) => onStage?.(stage));
      return Promise.resolve(stages.at(-1) ?? null);
    });
  const nothing: MarkedFace = {
    state: "none",
    rig: DEFAULT_RIG,
    frame: middleFrame(PHOTO),
  };
  const look = async (
    options: Partial<Parameters<typeof lookCloser>[2]> = {},
  ) => {
    const marks: Marks[] = [];
    const looked = await lookCloser(PHOTO, vi.fn(), {
      face: nothing,
      mayMove: () => true,
      onMarks: (next) => marks.push(next),
      signal: new AbortController().signal,
      ...options,
    });
    return { looked, marks };
  };

  it("hands on every better version, on the square that is shown", async () => {
    answers(faceAt(800, 450, 280), faceAt(810, 450, 280));
    const { looked, marks } = await look();
    expect(looked).toMatchObject({ state: "found", doubts: ["mouth"] });
    expect(marks.map(({ rig }) => Math.round(rig.head.cx * 900))).toEqual([
      450, 460, 460,
    ]);
    for (const { frame } of marks) expect(frame).toBe(nothing.frame);
  });

  it("goes to a head that is elsewhere or small, once", async () => {
    answers(faceAt(150, 300, 60), faceAt(150, 300, 60));
    const { marks } = await look();
    const [{ frame, rig }] = marks as [Marks];
    expect(isFramed(PHOTO, frame, rig)).toBe(true);
    expect(frame.x + rig.head.cx * frame.side).toBeCloseTo(150);
    expect(new Set(marks.map((mark) => mark.frame)).size).toBe(1);
  });

  it("leaves the square alone once the user has begun", async () => {
    const mayMove = () => false;
    answers(faceAt(800, 450, 60));
    const inside = await look({ mayMove });
    expect(inside.looked.state).toBe("found");
    expect(inside.marks.every(({ frame }) => frame === nothing.frame)).toBe(
      true,
    );
    answers(faceAt(150, 300, 60));
    const outside = await look({ mayMove });
    expect(outside.looked.state).toBe("outside");
    expect(outside.marks).toEqual([]);
  });

  it("shows the model only a square that was chosen, and stays on it", async () => {
    const kept = { x: 100, y: 200, side: 400 };
    answers(faceAt(60, 80, 30));
    const { marks } = await look({ kept, face: { ...nothing, frame: kept } });
    expect(vi.mocked(recognise).mock.lastCall?.[0]).toEqual({
      width: 400,
      height: 400,
    });
    expect(marks[0]?.frame).toBe(kept);
    expect(marks[0]?.rig.head.cx).toBeCloseTo(60 / 400);
  });

  it("keeps the finder's edge of a part that the model saw there too", async () => {
    const eye = (cx: number) => ({ cx, cy: 0.43, rx: 0.05, ry: 0.045 });
    const face: MarkedFace = {
      ...nothing,
      state: "unsure",
      rig: {
        ...DEFAULT_RIG,
        eyes: [eye(0.4), eye(0.9)],
        mouth: { cx: 0.5, cy: 0.2, rx: 0.1, ry: 0.05 },
        nose: { cx: 0.5, cy: 0.5, rx: 0.1, ry: 0.1 },
      },
    };
    answers({ ...faceAt(800, 450, 280), doubts: [] });
    const { marks, looked } = await look({ face });
    const { eyes, mouth, nose } = marks[0]!.rig;
    expect(eyes[0]).toEqual(eye(0.4));
    expect(eyes[1]!.cx).toBeCloseTo(0.5 + 280 / 3 / 900);
    expect(mouth!.cy).toBeCloseTo(0.5 + 140 / 900);
    // Nothing is marked that the model can't see.
    expect(nose).toBeNull();
    // One of them is wrong about the parts that are somewhere else.
    expect(looked.doubts).toEqual(["eye1", "mouth"]);

    // Edges that are only roughly right give way.
    const faint = await look({ face: { ...face, rough: true } });
    expect(faint.marks[0]!.rig.eyes[0]).not.toEqual(eye(0.4));
    expect(faint.looked.doubts).toEqual([]);
  });

  it("says why there is nothing better", async () => {
    answers();
    expect((await look()).looked.state).toBe("noFace");
    for (const state of ["needsKey", "cantSee", "failed"] as const) {
      vi.mocked(recognise).mockRejectedValue(new NoAnswer(state));
      const { looked, marks } = await look();
      expect(looked.state).toBe(state);
      expect(marks).toEqual([]);
    }
  });

  it("names the other model that got the picture, whatever came of it", async () => {
    const otherModel = "My Gemini";
    type Reply = Awaited<ReturnType<Parameters<typeof lookCloser>[1]>>;
    const lookWith = async (reply: Reply, mayMove = true) => {
      const { recognise: real } =
        await vi.importActual<typeof Recognise>("./recognise");
      vi.mocked(recognise).mockImplementation(real);
      return lookCloser(PHOTO, () => Promise.resolve(reply), {
        face: nothing,
        mayMove: () => mayMove,
        onMarks: vi.fn(),
        signal: new AbortController().signal,
      });
    };
    const saw = (answer: object) =>
      ({ state: "answered", answer, otherModel }) as Reply;
    const corner = { left: 10, top: 300, right: 160, bottom: 450 };
    const look = { hasFace: true, what: "a bear", head: corner, eyes: [] };

    expect(await lookWith(saw({ hasFace: false }))).toMatchObject({
      state: "noFace",
      otherModel,
    });
    expect(await lookWith(saw(look), false)).toMatchObject({
      state: "outside",
      otherModel,
    });
    expect(await lookWith(saw(look))).toMatchObject({
      state: "found",
      otherModel,
    });
    expect(await lookWith({ state: "failed", otherModel })).toMatchObject({
      state: "failed",
      otherModel,
    });
    expect(await lookWith({ state: "needsKey" })).toMatchObject({
      state: "needsKey",
      otherModel: null,
    });
  });

  it("keeps what the model saw when the shapes can't be fitted", async () => {
    answers(faceAt(800, 450, 280));
    vi.mocked(cutPhoto).mockImplementationOnce(() => {
      throw new Error("No canvas");
    });
    expect((await look()).looked.state).toBe("found");
  });

  it("shows nothing more once it was ended during the fitting", async () => {
    answers(faceAt(800, 450, 280));
    const ended = new AbortController();
    vi.mocked(loadPicture).mockImplementationOnce(() => {
      ended.abort();
      return Promise.resolve(null);
    });
    await expect(look({ signal: ended.signal })).rejects.toThrow();
  });
});
