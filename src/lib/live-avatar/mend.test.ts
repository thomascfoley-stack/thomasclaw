import { describe, expect, it } from "vitest";
import { mendPicture } from "./mend";

const SIDE = 64;
const BOX = { x0: 0.25, y0: 0.25, x1: 0.75, y1: 0.75 };
// A grey picture with a darker square in the middle.
const squareOf = (ground: number, part: number) => {
  const pixels = new Uint8ClampedArray(SIDE * SIDE * 4).fill(255);
  for (let i = 0; i < SIDE * SIDE; i += 1) {
    const x = i % SIDE;
    const y = Math.floor(i / SIDE);
    const inside = Math.max(Math.abs(x - 32), Math.abs(y - 32)) < 12;
    pixels.fill(inside ? part : ground, i * 4, i * 4 + 3);
  }
  return { pixels, side: SIDE };
};
const contrast = ({
  pixels,
  side,
}: {
  pixels: ArrayLike<number>;
  side: number;
}) => pixels[(side + 1) * 4]! - pixels[(side * (side / 2) + side / 2) * 4]!;

describe("mending a poor picture", () => {
  it("brings back the contrast of a dark or washed out one", () => {
    expect(contrast(mendPicture(squareOf(40, 10), BOX, 1))).toBeGreaterThan(
      180,
    );
    expect(contrast(mendPicture(squareOf(220, 190), BOX, 1))).toBeGreaterThan(
      180,
    );
  });

  it("leaves a good one as it is, and what is see-through see-through", () => {
    const good = squareOf(245, 5);
    good.pixels[3] = 0;
    const mended = mendPicture(good, BOX, 1);
    expect(contrast(mended)).toBe(240);
    expect(mended.pixels[3]).toBe(0);
  });

  it("makes it smaller when asked, in the same places", () => {
    const small = mendPicture(squareOf(245, 5), BOX, 2);
    expect(small.side).toBe(32);
    expect(contrast(small)).toBe(240);
  });
});
