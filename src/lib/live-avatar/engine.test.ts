import { describe, expect, it } from "vitest";
import { createAvatarEngine } from "./engine";
import { REST_POSE, type AvatarPose } from "./pose";
import type { AvatarRig } from "./rig";

const SIZE = 64;
const SKIN = [220, 170, 140] as const;
const WHITE = [250, 250, 250] as const;
const DARK = [20, 20, 20] as const;

const RIG: AvatarRig = {
  head: { cx: 0.5, cy: 0.5, rx: 0.4, ry: 0.4 },
  eyes: [
    { cx: 0.35, cy: 0.4, rx: 0.1, ry: 0.07 },
    { cx: 0.65, cy: 0.4, rx: 0.1, ry: 0.07 },
  ],
  mouth: { cx: 0.5, cy: 0.7, rx: 0.14, ry: 0.03 },
  nose: { cx: 0.5, cy: 0.55, rx: 0.05, ry: 0.05 },
  sways: [
    { label: "Hair", cx: 0.5, cy: 0.1, rx: 0.3, ry: 0.1, ax: 0.5, ay: 0.2 },
  ],
  energy: 1,
};

// A flat face: skin everywhere, two white eyes with dark pupils, a dark
// mouth line and a dark tuft of hair at the top.
function face(): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      let colour: readonly number[] = SKIN;
      for (const eye of RIG.eyes) {
        const u = (x / SIZE - eye.cx) / eye.rx;
        const v = (y / SIZE - eye.cy) / eye.ry;
        if (u * u + v * v < 1) colour = u * u + v * v < 0.2 ? DARK : WHITE;
      }
      if (Math.abs(y - 0.7 * SIZE) < 1 && Math.abs(x - 0.5 * SIZE) < 9) {
        colour = DARK;
      }
      if (y < 5 && Math.abs(x - 0.5 * SIZE) < 3) colour = DARK;
      pixels.set([...colour, 255], (y * SIZE + x) * 4);
    }
  }
  return pixels;
}

function draw(pose: Partial<AvatarPose>, pixels = face()) {
  const out = new Uint8ClampedArray(SIZE * SIZE * 4);
  createAvatarEngine(pixels, SIZE, RIG).render({ ...REST_POSE, ...pose }, out);
  return out;
}

const at = (pixels: Uint8ClampedArray, x: number, y: number) => [
  ...pixels.slice((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 4),
];

// The middle of everything dark inside a box.
function darkCentre(
  pixels: Uint8ClampedArray,
  box: { x0: number; x1: number; y0: number; y1: number },
) {
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (let y = box.y0; y <= box.y1; y += 1) {
    for (let x = box.x0; x <= box.x1; x += 1) {
      if ((pixels[(y * SIZE + x) * 4] ?? 255) < 90) {
        sumX += x;
        sumY += y;
        count += 1;
      }
    }
  }
  return { x: sumX / count, y: sumY / count, count };
}

const LEFT_EYE = { x0: 14, x1: 30, y0: 19, y1: 32 };
const pupil = { x: Math.round(0.35 * SIZE), y: Math.round(0.4 * SIZE) };

describe("avatar engine", () => {
  it("draws the picture untouched at rest", () => {
    const pixels = face();
    expect([...draw({}, pixels)]).toEqual([...pixels]);
  });

  it("closes the lids over the eyes, and leaves the rest of the face alone", () => {
    const shut = draw({ blink: [1, 1] });
    expect(darkCentre(shut, LEFT_EYE).count).toBe(0);
    const [red, green, blue] = at(shut, pupil.x, pupil.y - 2);
    expect(red).toBeGreaterThan(green ?? 0);
    expect(green).toBeGreaterThan(blue ?? 0);
    expect(red).toBeLessThan(WHITE[0] - 20);
    expect(at(shut, 32, 50)).toEqual([...SKIN, 255]);

    const half = draw({ blink: [0.75, 0.75] });
    const open = darkCentre(draw({}), LEFT_EYE).count;
    expect(darkCentre(half, LEFT_EYE).count).toBeGreaterThan(0);
    expect(darkCentre(half, LEFT_EYE).count).toBeLessThan(open);
  });

  it("blinks each eye on its own", () => {
    const wink = draw({ blink: [1, 0] });
    expect(darkCentre(wink, LEFT_EYE).count).toBe(0);
    expect(
      darkCentre(wink, { x0: 34, x1: 50, y0: 19, y1: 32 }).count,
    ).toBeGreaterThan(0);
  });

  it("opens the eyes wider than rest", () => {
    const wide = draw({ blink: [-0.35, -0.35] });
    expect(at(wide, pupil.x, pupil.y - 5)[2]).toBeGreaterThan(200);
    expect(at(draw({}), pupil.x, pupil.y - 5).slice(0, 3)).toEqual([...SKIN]);
  });

  it("moves the pupils with the gaze and keeps the eye where it is", () => {
    const rest = darkCentre(draw({}), LEFT_EYE);
    const right = darkCentre(draw({ gazeX: 1 }), LEFT_EYE);
    const down = darkCentre(draw({ gazeY: 1 }), LEFT_EYE);
    expect(right.x).toBeGreaterThan(rest.x + 1);
    expect(down.y).toBeGreaterThan(rest.y + 0.5);
    const edge = Math.round((0.35 - 0.1) * SIZE) + 1;
    expect(at(draw({ gazeX: 1 }), edge, pupil.y)[0]).toBeGreaterThan(235);
  });

  it("turns the head: the face slides and the corners stay put", () => {
    const rest = darkCentre(draw({}), LEFT_EYE);
    const turned = draw({ turnX: 1 });
    expect(darkCentre(turned, { ...LEFT_EYE, x1: 36 }).x).toBeGreaterThan(
      rest.x + 1.5,
    );
    expect(at(turned, 1, 62)).toEqual([...SKIN, 255]);
  });

  it("lifts the corners of the mouth into a smile", () => {
    const corner = { x0: 22, x1: 26, y0: 38, y1: 50 };
    const rest = darkCentre(draw({}), corner);
    const smiling = darkCentre(draw({ smile: 1 }), corner);
    expect(smiling.y).toBeLessThan(rest.y - 0.7);
  });

  it("opens the mouth", () => {
    const column = (pixels: Uint8ClampedArray) => {
      let darkness = 0;
      for (let y = 38; y <= 54; y += 1)
        darkness += 255 - (at(pixels, 32, y)[0] ?? 0);
      return darkness;
    };
    expect(column(draw({ open: 1 }))).toBeGreaterThan(column(draw({})) * 1.15);
  });

  it("sways a part at its far end and holds it where it is attached", () => {
    const tip = { x0: 20, x1: 44, y0: 0, y1: 4 };
    const rest = darkCentre(draw({}), tip);
    const swung = darkCentre(draw({ sways: [1] }), tip);
    expect(Math.abs(swung.x - rest.x)).toBeGreaterThan(0.6);
    const anchor = Math.round(0.2 * SIZE);
    expect(at(draw({ sways: [1] }), 32, anchor)).toEqual(
      at(draw({}), 32, anchor),
    );
  });

  it("keeps a see-through picture see-through", () => {
    const pixels = face();
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = 0;
    const out = draw({ blink: [1, 1], turnX: 1, smile: 1 }, pixels);
    expect(out.every((value) => value === 0)).toBe(true);
  });
});
