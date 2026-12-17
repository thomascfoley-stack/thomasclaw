import { describe, expect, it } from "vitest";
import { boxOf, hullOf } from "~/lib/live-avatar/outline";
import { DEFAULT_RIG, type AvatarRig } from "~/lib/live-avatar/rig";
import type { Picture } from "~/lib/live-avatar/snap";
import {
  fitAll,
  fitPart,
  frontOf,
  mergeFound,
  nextBase,
  partAfter,
  replacedBase,
  replaceFound,
  savedBase,
  SHEET,
  snapPart,
} from "./avatar-fit";

const SIDE = 256;

// Skin with two dark eyes, and a dark mouth if asked for.
function face(eyes: [number, number][], mouth = true): Picture {
  const pixels = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y += 1) {
    for (let x = 0; x < SIDE; x += 1) {
      const u = x / SIDE;
      const v = y / SIDE;
      const dark =
        eyes.some(
          ([cx, cy]) => ((u - cx) / 0.04) ** 2 + ((v - cy) / 0.07) ** 2 < 1,
        ) ||
        (mouth && Math.hypot(u - 0.5, v - 0.68) < 0.09 && v > 0.68);
      pixels.set(
        dark ? [30, 22, 20, 255] : [235, 190, 150, 255],
        (y * SIDE + x) * 4,
      );
    }
  }
  return { pixels, side: SIDE };
}

const eye = (cx: number) => ({ cx, cy: 0.45, rx: 0.05, ry: 0.07 });
const RIG: AvatarRig = {
  ...DEFAULT_RIG,
  eyes: [eye(0.39), eye(0.61)],
  mouth: { cx: 0.5, cy: 0.72, rx: 0.1, ry: 0.06 },
  sways: [],
};

describe("avatar fit", () => {
  it("fits the eyes and the mouth, and leaves a nose that has no edge", async () => {
    const picture = face([
      [0.4, 0.45],
      [0.6, 0.45],
    ]);
    const { rig, fitted } = await fitAll(RIG, picture);
    expect(fitted.map((part) => part.kind)).toEqual(["mouth", "eye", "eye"]);
    expect(rig.eyes[0]?.cx).toBeCloseTo(0.4, 1);
    expect(rig.eyes[0]?.rx).toBeCloseTo(0.04, 1);
    expect(rig.nose).toEqual(RIG.nose);
    expect(hullOf(rig.mouth!.outline!).filled).toBeGreaterThan(0.9);
    // Nothing is left to fit the second time.
    expect((await fitAll(rig, picture)).fitted).toEqual([]);
  });

  it("fits both eyes or neither", async () => {
    const { rig, fitted } = await fitAll(RIG, face([[0.4, 0.45]]));
    expect(fitted.map((part) => part.kind)).toEqual(["mouth"]);
    expect(rig.eyes).toEqual(RIG.eyes);
  });

  it("says when a part has no edge to snap to", async () => {
    const picture = face([], false);
    expect(fitPart(RIG, { kind: "mouth" }, picture)).toBeNull();
  });

  it("keeps what the user drew when the face is found again", async () => {
    const outline = [[0.4, 0.6, 0.6, 0.6, 0.5, 0.75]];
    const hand = (cx: number) => ({
      label: "Hand",
      hand: true,
      cx,
      cy: 0.7,
      rx: 0.08,
      ry: 0.1,
      ax: cx,
      ay: 0.9,
    });
    const mine: AvatarRig = {
      ...RIG,
      mouth: { ...RIG.mouth!, outline },
      nose: null,
      sways: [hand(0.9)],
    };
    const found: AvatarRig = {
      ...RIG,
      eyes: [eye(0.3), eye(0.5)],
      mouth: { cx: 0.2, cy: 0.2, rx: 0.1, ry: 0.1 },
      sways: [hand(0.88), hand(0.1)],
    };
    const base = { ...RIG, nose: null };
    const merged = mergeFound(mine, found, base);
    expect(merged.mouth?.outline).toBe(outline);
    expect(merged.eyes).toEqual(found.eyes);
    expect(merged.nose).toEqual(found.nose);
    expect(merged.sways.map((sway) => sway.cx)).toEqual([0.9, 0.1]);

    // Ovals put somewhere by hand stay there, and what was taken off doesn't
    // come back.
    const moved = { ...RIG, eyes: [eye(0.41), eye(0.61)], nose: null };
    const again = mergeFound(moved, found, { ...RIG, sways: [hand(0.9)] });
    expect(again.eyes).toEqual([moved.eyes[0], found.eyes[1]]);
    expect(again.mouth).toEqual(found.mouth);
    expect(again.nose).toBeNull();
    expect(again.sways.map((sway) => sway.cx)).toEqual([0.1]);
  });

  it("moves shapes the user didn't draw to another face", () => {
    const drawn = (cx: number) => ({
      ...eye(cx),
      outline: [[cx - 0.05, 0.45, cx, 0.38, cx + 0.05, 0.45, cx, 0.52]],
    });
    const base = { ...RIG, eyes: [drawn(0.39), drawn(0.61)] };
    const found = { ...RIG, eyes: [drawn(0.3), drawn(0.5)] };
    expect(mergeFound(base, found, base).eyes).toEqual(found.eyes);

    // One dent made by hand is enough for an eye to be theirs, from then on.
    const [left, right] = base.eyes;
    const dented = [[...left!.outline[0]!, 0.39, 0.45]];
    const mine = { ...base, eyes: [{ ...left!, outline: dented }, right!] };
    const merged = mergeFound(mine, found, base);
    expect(merged.eyes).toEqual([mine.eyes[0], found.eyes[1]]);
    const after = nextBase(merged, mine, base);
    expect(after.mouth).toEqual(merged.mouth);
    const other = { ...RIG, eyes: [drawn(0.32), drawn(0.52)] };
    expect(mergeFound(merged, other, after).eyes).toEqual([
      mine.eyes[0],
      other.eyes[1],
    ]);
  });

  it("puts the other eye right when the user has placed one", () => {
    const placed = { ...RIG, eyes: [eye(0.3), eye(0.61)] };
    const found = { ...RIG, eyes: [eye(0.31), eye(0.5)] };
    const better = replaceFound(placed, found, RIG);
    expect(better.eyes).toEqual([eye(0.3), eye(0.5)]);
    // And again with the next ones, while theirs stays.
    const base = replacedBase(placed, found, RIG);
    const last = { ...RIG, eyes: [eye(0.29), eye(0.49)] };
    expect(replaceFound(better, last, base).eyes).toEqual([
      eye(0.3),
      eye(0.49),
    ]);

    // The left mark put on the right eye leaves the right mark the left one.
    const crossed = { ...RIG, eyes: [eye(0.5), eye(0.61)] };
    const uncrossed = replaceFound(crossed, found, RIG);
    expect(uncrossed.eyes).toEqual([eye(0.5), eye(0.31)]);
    const next = replacedBase(crossed, found, RIG);
    expect(replaceFound(uncrossed, last, next).eyes).toEqual([
      eye(0.5),
      eye(0.29),
    ]);
    // With one eye found nobody can say which of the two it is.
    const one = { ...found, eyes: [eye(0.31)] };
    expect(replaceFound(placed, one, RIG).eyes).toEqual(placed.eyes);
  });

  it("puts better marks in the place of all that the user hasn't touched", () => {
    const ear = (cx: number, label = "Ear") => ({
      label,
      cx,
      cy: 0.2,
      rx: 0.06,
      ry: 0.1,
      ax: cx,
      ay: 0.3,
    });
    const base = { ...RIG, sways: [ear(0.2), ear(0.5), ear(0.8)] };
    const mine = {
      ...base,
      mouth: { ...RIG.mouth!, cy: 0.8 },
      // One taken off, one added, one left as it was.
      sways: [ear(0.2), ear(0.8), ear(0.4, "Mine")],
      energy: 1.5,
    };
    const found = {
      ...RIG,
      eyes: [eye(0.3)],
      nose: null,
      sways: [ear(0.21), ear(0.5), ear(0.95)],
    };
    const better = replaceFound(mine, found, base);
    expect(better).toMatchObject({
      head: found.head,
      eyes: found.eyes,
      mouth: mine.mouth,
      nose: null,
      energy: 1.5,
    });
    expect(better.sways.map(({ cx }) => cx)).toEqual([0.4, 0.21, 0.95]);

    // What the user put there is still theirs after another look.
    const after = nextBase(mine, mine, base);
    const again = replaceFound(mine, { ...found, sways: [] }, after);
    expect(again.sways).toEqual([ear(0.4, "Mine")]);
    expect(again.mouth).toEqual(mine.mouth);

    // The part that is picked is followed to its new number.
    const sway = (index: number) => ({ kind: "sway" as const, index });
    expect(partAfter(sway(0), mine, better)).toEqual(sway(1));
    expect(partAfter(sway(2), mine, better)).toEqual(sway(0));
    expect(partAfter({ kind: "nose" }, mine, better)).toBeNull();
    expect(partAfter({ kind: "head" }, mine, better)).toEqual({ kind: "head" });
  });

  it("keeps all of a saved avatar that may have been done by hand", () => {
    const outline = [[0.4, 0.6, 0.6, 0.6, 0.5, 0.75]];
    const sway = { ...eye(0.2), label: "Ear", ax: 0.2, ay: 0.4 };
    const saved = {
      ...RIG,
      mouth: { ...RIG.mouth!, outline },
      sways: [sway],
    };
    const found = { ...RIG, eyes: [eye(0.3)], mouth: null };
    const better = replaceFound(saved, found, savedBase(saved));
    expect(better.mouth).toEqual(saved.mouth);
    expect(better.sways).toEqual([sway]);
    expect(better.eyes).toEqual(found.eyes);
  });

  it("leaves a part alone that is in place already", async () => {
    const picture = face([
      [0.4, 0.45],
      [0.6, 0.45],
    ]);
    const exact = { ...RIG, eyes: [] };
    const merged = mergeFound(RIG, exact, RIG);
    const { fitted } = await fitAll(merged, picture, undefined, exact);
    expect(fitted.map((part) => part.kind)).toEqual(["eye", "eye"]);
  });

  it("trades the starting rig's hair for what is really on the picture", () => {
    const ear = (cx: number) => ({
      label: "Ear",
      cx,
      cy: 0.2,
      rx: 0.06,
      ry: 0.1,
      ax: cx,
      ay: 0.3,
    });
    const found = { ...RIG, sways: [ear(0.3), ear(0.7)] };
    const merged = mergeFound(DEFAULT_RIG, found, DEFAULT_RIG);
    expect(merged.sways).toEqual(found.sways);
  });

  it("keeps no mouth or nose that only marked where to start", () => {
    // As Crop to head does after no face was found: the user has put the head
    // in its place, and then a face without a nose is found there.
    const mine = {
      ...DEFAULT_RIG,
      head: { cx: 0.2, cy: 0.6, rx: 0.05, ry: 0.06 },
    };
    const found = { ...RIG, nose: null };
    const merged = mergeFound(mine, found, DEFAULT_RIG);
    expect(merged.nose).toBeNull();
    expect(merged.mouth).toEqual(found.mouth);
    const placed = {
      ...mine,
      nose: { cx: 0.21, cy: 0.61, rx: 0.01, ry: 0.01 },
    };
    expect(mergeFound(placed, found, DEFAULT_RIG).nose).toEqual(placed.nose);
    const mouthless = { ...found, mouth: null };
    expect(mergeFound(mine, mouthless, DEFAULT_RIG).mouth).toBeNull();
  });

  it("knows what will lie in front of a part before that is drawn", () => {
    const drawn = {
      ...RIG,
      sways: [
        {
          label: "Ear",
          cx: 0.5,
          cy: 0.57,
          rx: 0.1,
          ry: 0.1,
          ax: 0.5,
          ay: 0.5,
          outline: [[0.4, 0.47, 0.6, 0.47, 0.6, 0.67, 0.4, 0.67]],
        },
      ],
    };
    // An ear goes behind the nose, even while that is still an oval.
    expect(frontOf(drawn, { kind: "nose" })).toBeNull();
    expect(frontOf(drawn, { kind: "mouth" })).not.toBeNull();
  });

  it("stops once nobody is waiting for it", async () => {
    const picture = face([
      [0.4, 0.45],
      [0.6, 0.45],
    ]);
    const { rig, fitted } = await fitAll(RIG, picture, () => true);
    expect(fitted).toEqual([]);
    expect(rig).toBe(RIG);
  });

  it("fits a nose the colour of the head, and an eye that is half behind it", async () => {
    // A ball in front of a head of the same green, told apart by its shading
    // only, that covers the right side of one of two touching eyes.
    const ball = (u: number, v: number) => Math.hypot(u - 0.65, v - 0.5) / 0.22;
    const white = (cx: number, u: number, v: number) =>
      ((u - cx) / 0.06) ** 2 + ((v - 0.4) / 0.1) ** 2 < 1;
    const pixels = new Uint8ClampedArray(SIDE * SIDE * 4);
    for (let y = 0; y < SIDE; y += 1) {
      for (let x = 0; x < SIDE; x += 1) {
        const u = x / SIDE;
        const v = y / SIDE;
        const far = ball(u, v);
        const colour =
          far < 1
            ? [110 - 60 * far ** 3, 220 - 90 * far ** 3, 90 - 50 * far ** 3]
            : Math.hypot(u - 0.36, v - 0.41) < 0.03 ||
                Math.hypot(u - 0.21, v - 0.41) < 0.03
              ? [20, 30, 90]
              : white(0.4, u, v) || white(0.25, u, v)
                ? [250, 250, 250]
                : Math.hypot(u - 0.42, v - 0.5) < 0.36
                  ? [100, 205, 80]
                  : [255, 255, 255];
        pixels.set([...colour, 255], (y * SIDE + x) * 4);
      }
    }
    const picture = { pixels, side: SIDE };
    const rig: AvatarRig = {
      ...RIG,
      eyes: [
        { cx: 0.25, cy: 0.4, rx: 0.065, ry: 0.11 },
        { cx: 0.4, cy: 0.4, rx: 0.065, ry: 0.11 },
      ],
      mouth: null,
      nose: { cx: 0.64, cy: 0.51, rx: 0.2, ry: 0.23 },
    };
    const fit = await fitAll(rig, picture);
    expect(fit.fitted.map((part) => part.kind)).toEqual(["nose", "eye", "eye"]);
    const { nose, eyes } = fit.rig;
    expect(nose!.cx).toBeCloseTo(0.65, 1);
    expect(nose!.rx).toBeGreaterThan(0.21);
    expect(nose!.rx).toBeLessThan(0.23);
    expect(eyes[0]!.rx).toBeGreaterThan(0.055);
    // The half hidden one ends where the nose begins.
    const right = eyes[1]!.cx + eyes[1]!.rx;
    expect(right).toBeGreaterThan(0.42);
    expect(right).toBeLessThan(0.47);
  });

  it("takes all of a round nose from one stroke, but only the trunk from a stroke along it", async () => {
    const paint = (colour: (u: number, v: number) => number[]): Picture => {
      const pixels = new Uint8ClampedArray(SIDE * SIDE * 4);
      for (let i = 0; i < SIDE * SIDE; i += 1)
        pixels.set(
          [...colour((i % SIDE) / SIDE, Math.floor(i / SIDE) / SIDE), 255],
          i * 4,
        );
      return { pixels, side: SIDE };
    };
    const brush = (near: (u: number, v: number) => boolean) => ({
      mask: Uint8Array.from({ length: SHEET * SHEET }, (_, i) =>
        near((i % SHEET) / SHEET, Math.floor(i / SHEET) / SHEET) ? 1 : 0,
      ),
      side: SHEET,
    });
    const boxOfNose = (picture: Picture, hint: ReturnType<typeof brush>) => {
      const found = snapPart(RIG, { kind: "nose" }, picture, hint, 0.105);
      const box = boxOf(found!.outline);
      return [box.x0, box.y0, box.x1, box.y1];
    };
    const ball = paint((u, v) => {
      const far = Math.hypot(u - 0.5, v - 0.5) / 0.3;
      return far < 1
        ? [130 - 70 * far ** 2, 230 - 90 * far ** 2, 100 - 50 * far ** 2]
        : [250, 250, 250];
    });
    const line = brush(
      (u, v) => Math.abs(v - 0.5) < 0.035 && Math.abs(u - 0.5) < 0.24,
    );
    boxOfNose(ball, line).forEach((edge, i) =>
      expect(Math.abs(edge - (i < 2 ? 0.2 : 0.8))).toBeLessThan(0.02),
    );

    // A trunk in the colour of the head, with a line drawn around it, that
    // curves over a pink ear.
    const arc = (u: number, v: number) =>
      v > 0.42 ? Math.abs(Math.hypot(u - 0.5, v - 0.42) - 0.2) : 1;
    const head = paint((u, v) =>
      arc(u, v) < 0.05
        ? [150, 165, 190]
        : arc(u, v) < 0.058
          ? [80, 95, 120]
          : u > 0.6
            ? [230, 155, 165]
            : Math.hypot(u - 0.4, v - 0.5) < 0.38
              ? [150, 165, 190]
              : [250, 240, 220],
    );
    const along = brush((u, v) => arc(u, v) < 0.03);
    const [x0, y0, x1, y1] = boxOfNose(head, along);
    expect(x0).toBeGreaterThan(0.21);
    expect(x1).toBeLessThan(0.79);
    expect(y0).toBeGreaterThan(0.36);
    expect(y1).toBeLessThan(0.71);
  });

  it("takes the line drawn around a nose along with it", () => {
    // A lined nose in front of two lined eyes, in flat colours whose edges are
    // a pixel soft.
    const side = 512;
    const line = [30, 25, 25];
    const ovals: [number, number, number, number, number[]][] = [
      [200, 195, 52, 66, line],
      [200, 195, 47, 61, [255, 255, 255]],
      [312, 195, 52, 66, line],
      [312, 195, 47, 61, [255, 255, 255]],
      [256, 282, 62, 57, line],
      [256, 282, 57, 52, [235, 140, 110]],
    ];
    const pixels = new Uint8ClampedArray(side * side * 4);
    for (let i = 0; i < side * side; i += 1) {
      const x = (i % side) + 0.5;
      const y = Math.floor(i / side) + 0.5;
      let colour = [250, 215, 180];
      for (const [cx, cy, rx, ry, over] of ovals) {
        const far = Math.hypot((x - cx) / rx, (y - cy) / ry);
        const part = Math.min(1, Math.max(0, (1 - far) * ry + 0.5));
        colour = colour.map((value, k) => value + (over[k]! - value) * part);
      }
      pixels.set([...colour, 255], i * 4);
    }
    const mask = Uint8Array.from({ length: SHEET * SHEET }, (_, i) => {
      const x = (i % SHEET) / SHEET;
      const y = Math.floor(i / SHEET) / SHEET;
      const along = Math.min(0.57, Math.max(0.43, x));
      return Math.hypot(x - along, y - 0.55) < 0.035 ? 1 : 0;
    });
    const found = snapPart(
      RIG,
      { kind: "nose" },
      { pixels, side },
      { mask, side: SHEET },
      0.105,
    );
    const box = boxOf(found!.outline);
    const wide = ((box.x1 - box.x0) / 2) * side;
    const tall = ((box.y1 - box.y0) / 2) * side;
    expect(wide).toBeGreaterThan(60);
    expect(wide).toBeLessThan(66);
    expect(tall).toBeGreaterThan(55);
    expect(tall).toBeLessThan(61);
  });
});
