import { describe, expect, it } from "vitest";
import { fillOutline } from "./raster";
import { snapToEdges, type Hint, type Picture } from "./snap";

const SIDE = 384;
type Colour = readonly [number, number, number, number];
const SKIN: Colour = [236, 190, 150, 255];
const DARK: Colour = [30, 24, 22, 255];
const GREY: Colour = [150, 165, 190, 255];
const LINE: Colour = [80, 95, 120, 255];
const PINK: Colour = [230, 155, 165, 255];
const CLEAR: Colour = [0, 0, 0, 0];

// A picture from a rule for its colours, softened over a pixel at the edges
// like any real one, with a little grain.
function paint(colour: (x: number, y: number) => Colour): Picture {
  const pixels = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y += 1) {
    for (let x = 0; x < SIDE; x += 1) {
      const sum = [0, 0, 0, 0];
      for (const [dx, dy] of [
        [0.25, 0.25],
        [0.75, 0.25],
        [0.25, 0.75],
        [0.75, 0.75],
      ] as const) {
        const from = colour(x + dx, y + dy);
        for (let k = 0; k < 3; k += 1) sum[k]! += (from[k]! * from[3]) / 255;
        sum[3]! += from[3];
      }
      const solid = sum[3]! / 255;
      const grain = ((x * 37 + y * 91) % 7) - 3;
      const i = (y * SIDE + x) * 4;
      for (let k = 0; k < 3; k += 1)
        pixels[i + k] = solid > 0 ? sum[k]! / solid + grain : 0;
      pixels[i + 3] = sum[3]! / 4;
    }
  }
  return { pixels, side: SIDE };
}

const HINT = 256;
const hint = (inside: (x: number, y: number) => boolean): Hint => ({
  mask: Uint8Array.from({ length: HINT * HINT }, (_, i) =>
    inside(((i % HINT) + 0.5) / HINT, (Math.floor(i / HINT) + 0.5) / HINT)
      ? 1
      : 0,
  ),
  side: HINT,
});
const oval = (cx: number, cy: number, rx: number, ry: number) =>
  hint((x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1);
// A stroke of a round brush along a line.
const stroke = (points: [number, number][], radius: number) =>
  hint((x, y) =>
    points.slice(1).some(([bx, by], i) => {
      const [ax, ay] = points[i]!;
      const length = (bx - ax) ** 2 + (by - ay) ** 2;
      const t = Math.min(
        1,
        Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length),
      );
      return (
        Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) < radius
      );
    }),
  );

// How much of the true shape and the found one is shared.
function agreement(
  found: ReturnType<typeof snapToEdges>,
  truth: (x: number, y: number) => boolean,
) {
  if (!found) return 0;
  const cover = fillOutline(found.outline, SIDE);
  let both = 0;
  let either = 0;
  cover.forEach((part, i) => {
    const inside = truth((i % SIDE) + 0.5, Math.floor(i / SIDE) + 0.5) ? 1 : 0;
    both += Math.min(part, inside);
    either += Math.max(part, inside);
  });
  return both / either;
}

// A tall eye leaning to one side, with a highlight in it.
const eye = (x: number, y: number) => {
  const px = x - 190;
  const py = y - 180;
  const u = (px * 0.97 + py * 0.24) / 15;
  const v = (py * 0.97 - px * 0.24) / 30;
  return u * u + v * v < 1;
};
// An open mouth: a half moon, flat side up.
const mouth = (x: number, y: number) =>
  Math.hypot(x - 190, y - 200) < 50 && y > 205;

describe("snapToEdges", () => {
  it("pulls a rough oval onto an eye, highlight included", () => {
    const picture = paint((x, y) =>
      !eye(x, y)
        ? SKIN
        : Math.hypot(x - 186, y - 166) < 5
          ? [255, 255, 255, 255]
          : DARK,
    );
    const found = snapToEdges(picture, oval(0.51, 0.46, 0.055, 0.1), {
      kind: "fit",
    });
    expect(agreement(found, eye)).toBeGreaterThan(0.93);
    expect(found?.outline).toHaveLength(1);
  });

  it("pulls an oval onto an open mouth that fills half of it", () => {
    const picture = paint((x, y) =>
      !mouth(x, y)
        ? SKIN
        : Math.hypot(x - 190, y - 250) < 24
          ? [225, 70, 85, 255]
          : [95, 18, 24, 255],
    );
    const found = snapToEdges(picture, oval(0.5, 0.58, 0.15, 0.1), {
      kind: "fit",
    });
    expect(agreement(found, mouth)).toBeGreaterThan(0.95);
  });

  it("finds nothing to hold on to on plain skin", () => {
    const plain = paint(() => SKIN);
    expect(
      snapToEdges(plain, oval(0.5, 0.5, 0.1, 0.08), { kind: "fit" }),
    ).toBeNull();
    expect(
      snapToEdges(plain, oval(2, 2, 0.1, 0.08), { kind: "fit" }),
    ).toBeNull();
  });

  // A nose that runs from the face, whose colour it has, across an ear. Only
  // a thin line tells it from the face.
  const bar = (x: number, y: number, grow = 0) =>
    x > 110 - grow && x < 300 + grow && Math.abs(y - 190) < 22 + grow;
  const face = (x: number, y: number) => Math.hypot(x - 110, y - 190) < 95;

  it("selects a nose by a stroke along it, and not the ear or the face", () => {
    const picture = paint((x, y) =>
      bar(x, y, -3)
        ? GREY
        : bar(x, y)
          ? LINE
          : face(x, y)
            ? GREY
            : Math.hypot(x - 260, y - 190) < 75
              ? PINK
              : SKIN,
    );
    const found = snapToEdges(
      picture,
      stroke(
        [
          [0.33, 0.49],
          [0.75, 0.5],
        ],
        0.035,
      ),
      { kind: "brush", reach: 0.105 },
    );
    expect(agreement(found, bar)).toBeGreaterThan(0.95);
  });

  it("selects a whole hand from a stroke along the arm, up to its edge", () => {
    const hand = (x: number, y: number) =>
      (Math.abs(x - 200) < 20 && y > 150 && y < 300) ||
      [-34, -12, 12, 34].some(
        (dx) => Math.hypot(x - 200 - dx, Math.max(0, 110 - y)) < 9 && y < 160,
      ) ||
      Math.hypot(x - 200, y - 150) < 40;
    const picture = paint((x, y) =>
      hand(x, y) ? SKIN : y >= 300 && Math.abs(x - 200) < 60 ? PINK : CLEAR,
    );
    const found = snapToEdges(
      picture,
      stroke(
        [
          [0.52, 0.74],
          [0.52, 0.36],
        ],
        0.035,
      ),
      { kind: "brush", reach: 0.12 },
    );
    expect(agreement(found, hand)).toBeGreaterThan(0.95);
  });

  it("selects an arm by a stroke that half slips off it, beside a cheek in the same colour", () => {
    const shade = (y: number): Colour => [
      236 - y / 8,
      190 - y / 8,
      150 - y / 9,
      255,
    ];
    const arm = (x: number, y: number) =>
      Math.abs(x - 250) < 24 && y > 90 && y < 330;
    const picture = paint((x, y) => {
      if (arm(x, y)) return shade(y);
      return Math.hypot(x - 90, y - 190) < 105 ? shade(y + 40) : CLEAR;
    });
    const found = snapToEdges(
      picture,
      stroke(
        [
          [0.6, 0.8],
          [0.6, 0.3],
        ],
        0.04,
      ),
      { kind: "brush", reach: 0.12, plain: true },
    );
    expect(agreement(found, arm)).toBeGreaterThan(0.93);
  });
});
