import { describe, expect, it } from "vitest";
import { cutFigure, cutHead, facingOf, standsAlone } from "./cutout";
import { avatarRigSchema, DEFAULT_RIG, fitRig, type AvatarRig } from "./rig";

const SIZE = 96;

type Shape = { cx: number; cy: number; rx: number; ry: number };

const rigWith = (head: Shape, shift = 0): AvatarRig => {
  const eye = { rx: 0.03, ry: 0.04, cy: head.cy };
  return fitRig({
    ...DEFAULT_RIG,
    head: { ...DEFAULT_RIG.head, ...head },
    eyes: DEFAULT_RIG.eyes.slice(0, 2).map((was, i) => ({
      ...was,
      ...eye,
      cx: head.cx + shift + (i ? 0.08 : -0.08),
    })),
    mouth: null,
    nose: null,
    sways: [],
  });
};

// Red ovals on a plain white background.
function picture(shapes: Shape[]): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4).fill(255);
  for (let i = 0; i < SIZE * SIZE; i += 1) {
    const u = ((i % SIZE) + 0.5) / SIZE;
    const v = (Math.floor(i / SIZE) + 0.5) / SIZE;
    if (
      shapes.some(
        (s) => ((u - s.cx) / s.rx) ** 2 + ((v - s.cy) / s.ry) ** 2 < 1,
      )
    ) {
      pixels.set([200, 40, 40, 255], i * 4);
    }
  }
  return pixels;
}

const alphaAt = (pixels: Uint8ClampedArray, u: number, v: number) =>
  pixels[(Math.floor(v * SIZE) * SIZE + Math.floor(u * SIZE)) * 4 + 3];

describe("cutFigure", () => {
  const head = { cx: 0.5, cy: 0.4, rx: 0.3, ry: 0.28 };
  const feet = [
    { cx: 0.33, cy: 0.8, rx: 0.13, ry: 0.14 },
    { cx: 0.67, cy: 0.8, rx: 0.13, ry: 0.14 },
  ];
  const body = { cx: 0.5, cy: 0.66, rx: 0.25, ry: 0.15 };

  it("keeps the body and drops the background", () => {
    const figure = cutFigure(
      picture([head, body, ...feet]),
      SIZE,
      rigWith(head),
    );
    expect(figure).not.toBeNull();
    expect(alphaAt(figure!.pixels, 0.33, 0.85)).toBeGreaterThan(200);
    expect(alphaAt(figure!.pixels, 0.04, 0.04)).toBe(0);
  });

  it("stands alone on two feet, and not as a bust", () => {
    const standing = cutFigure(
      picture([head, body, ...feet]),
      SIZE,
      rigWith(head),
    );
    expect(standsAlone(standing!, SIZE)).toBe(true);
    const bust = cutFigure(picture([head]), SIZE, rigWith(head));
    expect(standsAlone(bust!, SIZE)).toBe(false);
  });

  it("cuts the head off a body that gets legs", () => {
    const cut = cutHead(picture([head, body, ...feet]), SIZE, rigWith(head));
    expect(alphaAt(cut.pixels, 0.5, 0.4)).toBeGreaterThan(200);
    expect(alphaAt(cut.pixels, 0.33, 0.88)).toBe(0);
  });
});

describe("facingOf", () => {
  const head = { cx: 0.5, cy: 0.4, rx: 0.3, ry: 0.28 };
  it("tells which side the face is on", () => {
    expect(facingOf(rigWith(head))).toBeCloseTo(0);
    expect(facingOf(rigWith(head, 0.1))).toBeGreaterThan(0.15);
    expect(facingOf(rigWith(head, -0.1))).toBeLessThan(-0.15);
  });
});

describe("the body choice", () => {
  it("is kept with the rig, and optional", () => {
    const rig = avatarRigSchema.parse({ ...DEFAULT_RIG, body: "own" });
    expect(fitRig(rig).body).toBe("own");
    expect(fitRig(DEFAULT_RIG)).not.toHaveProperty("body");
  });
});
