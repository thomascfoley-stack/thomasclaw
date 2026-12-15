import { describe, expect, it } from "vitest";
import { createAvatarEngine } from "./engine";
import { REST_POSE, type AvatarPose } from "./pose";
import type { Outline } from "./outline";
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

const ringOf = (cx: number, cy: number, rx: number, ry: number): Outline => [
  Array.from({ length: 48 }, (_, i) => {
    const turn = (i / 48) * Math.PI * 2;
    return [cx + rx * Math.cos(turn), cy + ry * Math.sin(turn)];
  }).flat(),
];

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

// A red nose lying across a blue ear, on skin: the ear is a square on the
// right, the nose a bar that covers part of it.
describe("parts with an exact outline", () => {
  const RED = [200, 30, 30] as const;
  const BLUE = [30, 60, 200] as const;
  const box = (x0: number, y0: number, x1: number, y1: number): Outline => [
    [x0, y0, x1, y0, x1, y1, x0, y1].map((value) => value / SIZE),
  ];
  const EAR = box(36, 16, 56, 44);
  const NOSE = box(16, 26, 46, 36);
  const picture = () => {
    const pixels = new Uint8ClampedArray(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        const inNose = x >= 16 && x < 46 && y >= 26 && y < 36;
        const inEar = x >= 36 && x < 56 && y >= 16 && y < 44;
        const colour = inNose ? RED : inEar ? BLUE : SKIN;
        pixels.set([...colour, 255], (y * SIZE + x) * 4);
      }
    }
    return pixels;
  };
  const place = (outline: Outline) => {
    const xs = outline[0]!.filter((_, i) => i % 2 === 0);
    const ys = outline[0]!.filter((_, i) => i % 2 === 1);
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
    const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
    return {
      cx: (x0 + x1) / 2,
      cy: (y0 + y1) / 2,
      rx: (x1 - x0) / 2,
      ry: (y1 - y0) / 2,
    };
  };
  const ear = { ...place(EAR), label: "Ear", ax: 46 / SIZE, ay: 16 / SIZE };
  const bare: AvatarRig = {
    ...RIG,
    eyes: [],
    mouth: null,
    nose: null,
    sways: [],
  };
  const play = (rig: Partial<AvatarRig>, pose: Partial<AvatarPose>) => {
    const out = new Uint8ClampedArray(SIZE * SIZE * 4);
    createAvatarEngine(picture(), SIZE, { ...bare, ...rig }).render(
      { ...REST_POSE, ...pose },
      out,
    );
    return out;
  };
  const count = (
    pixels: Uint8ClampedArray,
    colour: readonly [number, number, number],
    where: (x: number, y: number) => boolean,
  ) => {
    let found = 0;
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        if (!where(x, y)) continue;
        const [r, g, b] = at(pixels, x, y) as [number, number, number];
        const off =
          Math.abs(r - colour[0]) +
          Math.abs(g - colour[1]) +
          Math.abs(b - colour[2]);
        if (off < 60) found += 1;
      }
    }
    return found;
  };
  const drawnNose = { ...place(NOSE), outline: NOSE };
  const drawnEar = { ...ear, outline: EAR };

  it("looks like the picture at rest", () => {
    const still = play({ nose: drawnNose, sways: [drawnEar] }, {});
    const original = picture();
    let worst = 0;
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        // The soft edge of a cut-out is a blend, so edges are left out.
        const near = [16, 36, 46, 56].some((edge) => Math.abs(x - edge) < 3);
        const level = [16, 26, 36, 44].some((edge) => Math.abs(y - edge) < 3);
        if (near || level) continue;
        const i = (y * SIZE + x) * 4;
        for (let k = 0; k < 4; k += 1)
          worst = Math.max(worst, Math.abs(still[i + k]! - original[i + k]!));
      }
    }
    expect(worst).toBeLessThan(3);
  });

  it("wiggles only the nose: the ear it lies across keeps its edge", () => {
    const right = play({ nose: drawnNose }, { nose: 1 });
    const left = play({ nose: drawnNose }, { nose: -1 });
    const tip = (x: number, y: number) => y > 28 && y < 34 && x > 40;
    expect(count(right, RED, tip)).toBeGreaterThan(count(left, RED, tip));
    // What the nose uncovers is ear, not a ghost of the nose or a hole.
    expect(at(left, 46, 31)[2]).toBeGreaterThan(150);
    for (const pixels of [left, right]) {
      // The rest of the ear, right up to the nose, hasn't moved at all.
      for (const [x, y] of [
        [40, 22],
        [40, 40],
        [55, 31],
        [37, 18],
      ] as const)
        expect(at(pixels, x, y)).toEqual([...BLUE, 255]);
    }
  });

  it("swings the ear behind the nose and leaves the nose alone", () => {
    const rest = play({ nose: drawnNose, sways: [drawnEar] }, {});
    const swung = play({ nose: drawnNose, sways: [drawnEar] }, { sways: [1] });
    const foot = (x: number, y: number) => y >= 40 && y < 44 && x < 36;
    const side = (x: number, y: number) => y >= 40 && y < 44 && x >= 56;
    expect(count(swung, BLUE, foot) + count(swung, BLUE, side)).toBeGreaterThan(
      count(rest, BLUE, foot) + count(rest, BLUE, side) + 3,
    );
    const inNose = (x: number, y: number) =>
      x >= 18 && x < 44 && y >= 28 && y < 34;
    expect(count(swung, RED, inNose)).toBe(26 * 6);
    expect(count(swung, RED, (x, y) => !inNose(x, y))).toBe(
      count(rest, RED, (x, y) => !inNose(x, y)),
    );
  });

  it("puts the ear over the nose once it is brought to the front", () => {
    const over = play(
      { nose: drawnNose, sways: [{ ...drawnEar, front: 1 }] },
      {},
    );
    // The overlap belongs to the ear now, so it stays when the nose moves.
    const moved = play(
      { nose: drawnNose, sways: [{ ...drawnEar, front: 1 }] },
      { nose: 1 },
    );
    expect(at(moved, 41, 31)).toEqual(at(over, 41, 31));
    expect(at(moved, 41, 31)[0]).toBeGreaterThan(150);
  });

  it("closes a drawn eye along its own edge", () => {
    // A white eye with a fringe hanging over its left half.
    const pixels = new Uint8ClampedArray(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        const fringe = x < 30 && y < 28;
        const eye = x >= 20 && x < 44 && y >= 22 && y < 36;
        pixels.set(
          [...(fringe ? DARK : eye ? WHITE : SKIN), 255],
          (y * SIZE + x) * 4,
        );
      }
    }
    const outline = [
      [20, 28, 30, 28, 30, 22, 44, 22, 44, 36, 20, 36].map((v) => v / SIZE),
    ];
    const shut = new Uint8ClampedArray(pixels.length);
    createAvatarEngine(pixels, SIZE, {
      ...bare,
      eyes: [{ cx: 0.5, cy: 29 / SIZE, rx: 12 / SIZE, ry: 7 / SIZE, outline }],
    }).render({ ...REST_POSE, blink: [1, 1] }, shut);
    const white = (x: number, y: number) =>
      x > 24 && x < 40 && y > 23 && y < 35;
    expect(count(shut, WHITE, white)).toBe(0);
    expect(at(shut, 24, 20).slice(0, 3)).toEqual([...DARK]);
  });

  it("turns a head by its drawn edge and opens a mouth along its own line", () => {
    const head = { ...place(box(8, 8, 56, 56)), outline: box(8, 8, 56, 56) };
    const turned = play({ head }, { turnX: 1 });
    expect(at(turned, 1, 1)).toEqual([...SKIN, 255]);
    expect(at(turned, 16, 31)).not.toEqual(at(picture(), 16, 31));
    const mouth = {
      ...place(box(16, 26, 46, 36)),
      outline: [[16, 36, 46, 26, 46, 28, 16, 38].map((v) => v / SIZE)],
    };
    expect(() => play({ mouth }, { open: 1, smile: 1 })).not.toThrow();
  });

  it("waves a hand from where its arm begins, and not with the head", () => {
    // The nose's bar stands in for an arm that hangs from its left end.
    const arm = {
      ...drawnNose,
      label: "Hand",
      hand: true,
      ax: 16 / SIZE,
      ay: 31 / SIZE,
    };
    const tip = (x: number, y: number) => x > 38 && x < 50 && y < 25;
    const rest = play({ sways: [arm] }, {});
    const up = play({ sways: [arm] }, { sways: [-1] });
    expect(count(rest, RED, tip)).toBe(0);
    expect(count(up, RED, tip)).toBeGreaterThan(20);
    expect(at(up, 18, 31)).toEqual(at(rest, 18, 31));
    expect(at(play({ sways: [arm] }, { turnX: 1 }), 30, 31)).toEqual(
      at(rest, 30, 31),
    );
  });

  it("slides an iris as one piece and shuts the lids without moving what is next to them", () => {
    // Two drawn eyes side by side, each white with a dark iris.
    const inEye = (cx: number, x: number, y: number) =>
      ((x - cx) / 9) ** 2 + ((y - 30) / 11) ** 2 < 1;
    const pixels = new Uint8ClampedArray(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        const px = x + 0.5;
        const py = y + 0.5;
        const iris = [22, 42].some((cx) => Math.hypot(px - cx, py - 30) < 4);
        const white = inEye(22, px, py) || inEye(42, px, py);
        pixels.set(
          [...(iris ? DARK : white ? WHITE : SKIN), 255],
          (y * SIZE + x) * 4,
        );
      }
    }
    const eye = (cx: number) => ({
      cx: cx / SIZE,
      cy: 30 / SIZE,
      rx: 9 / SIZE,
      ry: 11 / SIZE,
      outline: [
        Array.from({ length: 40 }, (_, i) => {
          const turn = (i / 40) * Math.PI * 2;
          return [cx + 9 * Math.cos(turn), 30 + 11 * Math.sin(turn)];
        })
          .flat()
          .map((value) => value / SIZE),
      ],
    });
    const engine = createAvatarEngine(pixels, SIZE, {
      ...bare,
      eyes: [eye(22), eye(42)],
    });
    const draw = (pose: Partial<AvatarPose>) => {
      const out = new Uint8ClampedArray(pixels.length);
      engine.render({ ...REST_POSE, ...pose }, out);
      return out;
    };
    const widthOf = (frame: Uint8ClampedArray) =>
      count(frame, DARK, (x, y) => x < 32 && y === 30);
    const rest = draw({});
    const right = draw({ gazeX: 1 });
    expect(widthOf(right)).toBeGreaterThanOrEqual(widthOf(rest) - 1);
    expect(widthOf(right)).toBeLessThanOrEqual(widthOf(rest) + 1);
    expect(at(right, 19, 30)[0]).toBeGreaterThan(200);

    // One eye winks: it is all skin, and the one beside it doesn't budge.
    const wink = draw({ blink: [1, 0] });
    expect(count(wink, WHITE, (x) => x < 31)).toBe(0);
    for (let y = 18; y < 42; y += 4)
      expect(at(wink, 38, y)).toEqual(at(rest, 38, y));
  });

  describe("with a large nose in front of both eyes", () => {
    const side = 128;
    const eyeAt = (cx: number, rx = 0.11, ry = 0.15) => ({
      cx,
      cy: 0.4,
      rx,
      ry,
      outline: ringOf(cx, 0.4, rx, ry),
    });
    const nose = { cx: 0.5, cy: 0.55, rx: 0.18, ry: 0.15 };
    const rig: AvatarRig = {
      ...RIG,
      eyes: [eyeAt(0.34), eyeAt(0.66)],
      mouth: null,
      nose: { ...nose, outline: ringOf(0.5, 0.55, 0.18, 0.15) },
      sways: [],
    };
    const far = (
      x: number,
      y: number,
      at: { cx: number; cy: number; rx: number; ry: number },
    ) => Math.hypot((x / side - at.cx) / at.rx, (y / side - at.cy) / at.ry);
    // Every edge is a couple of pixels soft, as in a real picture.
    const pixels = new Uint8ClampedArray(side * side * 4);
    for (let i = 0; i < side * side; i += 1) {
      const x = (i % side) + 0.5;
      const y = Math.floor(i / side) + 0.5;
      let colour: number[] = [...SKIN];
      const lay = (
        over: readonly number[],
        at: { cx: number; cy: number; rx: number; ry: number },
      ) => {
        const past = (1 - far(x, y, at)) * Math.min(at.rx, at.ry) * side;
        const part = Math.min(1, Math.max(0, past / 2.5 + 0.5));
        colour = colour.map((value, k) => value + (over[k]! - value) * part);
      };
      for (const eye of rig.eyes) {
        lay(WHITE, eye);
        lay([20, 60, 200], { ...eye, cy: 0.44, rx: 0.06, ry: 0.09 });
      }
      lay([250, 200, 120], nose);
      pixels.set([...colour, 255], i * 4);
    }
    const render = (pose: Partial<AvatarPose>) => {
      const out = new Uint8ClampedArray(side * side * 4);
      createAvatarEngine(pixels, side, rig).render(
        { ...REST_POSE, ...pose },
        out,
      );
      return out;
    };

    it("shows exactly the picture it was given at rest", () => {
      const off = [...render({})]
        .map((value, i) => Math.abs(value - pixels[i]!))
        .filter((by) => by > 2);
      expect(off.length).toBeLessThan(10);
      expect(Math.max(0, ...off)).toBeLessThan(10);
    });

    it("shuts the eyes behind the nose, and leaves none of them on its edge", () => {
      const shut = render({ blink: [1, 1] });
      for (let i = 0; i < side * side; i += 1) {
        const x = (i % side) + 0.5;
        const y = Math.floor(i / side) + 0.5;
        const [red, , blue] = shut.slice(i * 4, i * 4 + 3);
        // Nothing as blue as the irises anywhere.
        expect(blue! - red!).toBeLessThan(30);
        if (far(x, y, nose) < 0.85)
          expect(Math.abs(red! - pixels[i * 4]!)).toBeLessThan(6);
      }
    });
  });

  describe("with eyes that have an exact shape", () => {
    const side = 96;
    const RED_IRIS = [200, 20, 20] as const;
    const BLUE_IRIS = [20, 40, 200] as const;
    type Spot = { cx: number; cy: number; rx: number; ry: number };
    const spot = (cx: number, cy: number, rx: number, ry = rx): Spot => ({
      cx,
      cy,
      rx,
      ry,
    });
    const drawn = (at: Spot) => ({
      ...at,
      outline: ringOf(at.cx, at.cy, at.rx, at.ry),
    });
    // Coloured ovals, the later ones on top, with nothing behind them.
    const paint = (
      spots: (readonly [Spot, readonly number[], lean?: number])[],
    ) => {
      const pixels = new Uint8ClampedArray(side * side * 4);
      for (let i = 0; i < side * side; i += 1) {
        const x = ((i % side) + 0.5) / side;
        const y = (Math.floor(i / side) + 0.5) / side;
        for (const [{ cx, cy, rx, ry }, colour, lean = 0] of spots) {
          const u = (x - cx) * Math.cos(lean) + (y - cy) * Math.sin(lean);
          const v = (y - cy) * Math.cos(lean) - (x - cx) * Math.sin(lean);
          if (Math.hypot(u / rx, v / ry) < 1)
            pixels.set([colour[0]!, colour[1]!, colour[2]!, 255], i * 4);
        }
      }
      return pixels;
    };
    const render = (
      pixels: Uint8ClampedArray,
      rig: Partial<AvatarRig>,
      pose: Partial<AvatarPose>,
    ) => {
      const out = new Uint8ClampedArray(side * side * 4);
      createAvatarEngine(pixels, side, {
        ...RIG,
        eyes: [],
        mouth: null,
        nose: null,
        sways: [],
        ...rig,
      }).render({ ...REST_POSE, ...pose }, out);
      return out;
    };
    const unlike = (
      a: Uint8ClampedArray,
      b: Uint8ClampedArray,
      where: (x: number, y: number) => boolean,
    ) => {
      let found = 0;
      for (let i = 0; i < side * side; i += 1) {
        if (!where((i % side) / side, Math.floor(i / side) / side)) continue;
        const off = [0, 1, 2].reduce(
          (sum, k) => sum + Math.abs(a[i * 4 + k]! - b[i * 4 + k]!),
          0,
        );
        if (off > 60) found += 1;
      }
      return found;
    };

    it("keeps eyes that bulge out of a see-through picture whole", () => {
      const eyes = [spot(0.36, 0.26, 0.12), spot(0.64, 0.26, 0.12)];
      const pixels = paint([
        [spot(0.5, 0.6, 0.36), [60, 170, 70]],
        ...eyes.map((eye) => [eye, WHITE] as [Spot, readonly number[]]),
        ...eyes.map(
          (eye) =>
            [{ ...eye, rx: 0.05, ry: 0.05 }, BLUE_IRIS] as [
              Spot,
              readonly number[],
            ],
        ),
      ]);
      const rig = { eyes: eyes.map(drawn) };
      const rest = render(pixels, rig, {});
      for (const pose of [{ gazeX: 1 }, { gazeX: -1, gazeY: -1 }]) {
        const looking = render(pixels, rig, pose);
        for (let i = 3; i < looking.length; i += 4)
          expect(Math.abs(looking[i]! - rest[i]!)).toBeLessThan(40);
      }
      // Shut, they are the green of the head, not black.
      const shut = render(pixels, rig, { blink: [1, 1] });
      const lid = Math.round(0.3 * side) * side + Math.round(0.36 * side);
      expect(shut[lid * 4 + 1]!).toBeGreaterThan(100);
    });

    it("shows nothing of the eye beside it when two touch", () => {
      const left = spot(0.38, 0.5, 0.12, 0.16);
      const right = spot(0.62, 0.5, 0.12, 0.16);
      const pixels = paint([
        [spot(0.5, 0.5, 2), SKIN],
        [left, WHITE],
        [right, WHITE],
        [spot(0.4, 0.5, 0.05), BLUE_IRIS],
        [spot(0.57, 0.5, 0.05), RED_IRIS],
      ]);
      const looking = render(
        pixels,
        { eyes: [drawn(left), drawn(right)] },
        { gazeX: -1 },
      );
      for (let i = 0; i < side * side; i += 1) {
        if ((i % side) / side > 0.48) continue;
        const [red, green] = looking.slice(i * 4, i * 4 + 2);
        expect(red! - green!).toBeLessThan(80);
      }
    });

    it("makes an iris whole when it looks out from behind a nose", () => {
      const eye = spot(0.4, 0.4, 0.2, 0.26);
      const nose = spot(0.56, 0.64, 0.18);
      // A dark-rimmed iris with a pupil and a glint, upright or leaning.
      for (const lean of [0, 0.5]) {
        const inner = (rx: number, ry: number, colour: readonly number[]) =>
          [spot(0.42, 0.46, rx, ry), colour, lean] as const;
        const face = [
          [spot(0.5, 0.5, 2), SKIN],
          [eye, WHITE],
          inner(0.08, 0.11, DARK),
          inner(0.065, 0.095, BLUE_IRIS),
          inner(0.03, 0.045, DARK),
          [spot(0.4, 0.4, 0.015), WHITE],
        ] as const;
        const covered = paint([...face, [nose, [235, 140, 110]]]);
        const rig = { eyes: [drawn(eye)] };
        const hiding = { ...rig, nose: drawn(nose) };
        const looking = { gazeX: -0.9, gazeY: -0.9 };
        const seen = render(covered, hiding, looking);
        const truth = render(paint([...face]), rig, looking);
        // Pixels clear of the nose that are like nothing within a pixel of
        // where they should be: the two may travel a little differently.
        let off = 0;
        for (let i = side + 1; i < side * (side - 1) - 1; i += 1) {
          const x = (i % side) / side;
          const y = Math.floor(i / side) / side;
          if (Math.hypot((x - eye.cx) / eye.rx, (y - eye.cy) / eye.ry) > 0.9)
            continue;
          if (Math.hypot(x - nose.cx, y - nose.cy) < nose.rx + 0.03) continue;
          const least = Math.min(
            ...[-1, 0, 1].flatMap((down) =>
              [-1, 0, 1].map((right) => {
                const at = (i + down * side + right) * 4;
                return [0, 1, 2].reduce(
                  (sum, k) => sum + Math.abs(seen[i * 4 + k]! - truth[at + k]!),
                  0,
                );
              }),
            ),
          );
          if (least > 120) off += 1;
        }
        expect(off, `leaning ${lean}`).toBeLessThan(12);
        // At rest it is the picture as it was.
        const rest = render(covered, hiding, {});
        expect(unlike(rest, covered, () => true)).toBeLessThan(12);
      }
    });

    it("leaves nothing of an arm behind on a see-through picture", () => {
      const arm = spot(0.6, 0.45, 0.07, 0.25);
      // Light, with a dark line drawn around it.
      const pixels = paint([
        [arm, [120, 60, 30]],
        [{ ...arm, rx: 0.05, ry: 0.23 }, SKIN],
      ]);
      const hand = { ...drawn(arm), label: "Hand", hand: true };
      const waving = render(
        pixels,
        { sways: [{ ...hand, ax: 0.6, ay: 0.7 }] },
        { sways: [1] },
      );
      const shown = (picture: Uint8ClampedArray) =>
        picture.filter((alpha, i) => i % 4 === 3 && alpha > 8).length;
      // It has really moved, and takes up no more room than it did.
      expect(unlike(waving, pixels, () => true)).toBeGreaterThan(200);
      expect(shown(waving)).toBeLessThan(1.2 * shown(pixels));
    });

    it("lets a mouth inside a beard still move, and an eye in its fur", () => {
      const mouth = spot(0.5, 0.7, 0.1, 0.04);
      const eye = spot(0.3, 0.35, 0.06);
      const beard = spot(0.5, 0.72, 0.24, 0.2);
      const fur = spot(0.3, 0.35, 0.14);
      const pixels = paint([
        [spot(0.5, 0.5, 2), SKIN],
        [beard, [240, 240, 235]],
        [mouth, [120, 30, 30]],
        [fur, [120, 80, 50]],
        [eye, WHITE],
      ]);
      const sway = (at: Spot, label: string) => ({
        ...drawn(at),
        label,
        ax: at.cx,
        ay: at.cy - at.ry,
      });
      const rig = {
        mouth,
        eyes: [eye],
        sways: [sway(beard, "Beard"), sway(fur, "Patch")],
      };
      const rest = render(pixels, rig, {});
      const talking = render(pixels, rig, { open: 1 });
      const winking = render(pixels, rig, { blink: [1, 1] });
      expect(unlike(rest, talking, (_, y) => y > 0.55)).toBeGreaterThan(20);
      expect(unlike(rest, winking, (_, y) => y < 0.5)).toBeGreaterThan(40);
    });
  });
});
