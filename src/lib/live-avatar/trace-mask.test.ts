import { describe, expect, it } from "vitest";
import { fillOutline } from "./raster";
import { traceMask } from "./trace-mask";

const SIDE = 128;

function paint(inside: (x: number, y: number) => boolean) {
  return Uint8Array.from({ length: SIDE * SIDE }, (_, i) =>
    inside((i % SIDE) + 0.5, Math.floor(i / SIDE) + 0.5) ? 255 : 0,
  );
}

// How much of two shapes is shared: 1 when they are the same.
function overlap(mask: Uint8Array) {
  const outline = traceMask(mask, SIDE);
  if (!outline) return 0;
  const cover = fillOutline(outline, SIDE);
  let both = 0;
  let either = 0;
  mask.forEach((value, i) => {
    both += Math.min(value / 255, cover[i]!);
    either += Math.max(value / 255, cover[i]!);
  });
  return both / either;
}

const within = (x: number, y: number, cx: number, cy: number, r: number) =>
  Math.hypot(x - cx, y - cy) < r;

describe("traceMask", () => {
  it("follows what was painted, whatever its shape", () => {
    const blob = paint((x, y) => within(x, y, 60, 60, 25));
    const bite = paint(
      (x, y) => within(x, y, 60, 60, 25) && !within(x, y, 82, 55, 14),
    );
    const bar = paint((x, y) => Math.abs(x - y) < 6 && x > 20 && x < 100);
    for (const mask of [blob, bite, bar])
      expect(overlap(mask)).toBeGreaterThan(0.95);
  });

  it("keeps separate pieces and holes", () => {
    const ring = paint(
      (x, y) => within(x, y, 50, 50, 30) && !within(x, y, 50, 50, 12),
    );
    expect(traceMask(ring, SIDE)).toHaveLength(2);
    expect(overlap(ring)).toBeGreaterThan(0.96);
    const two = paint(
      (x, y) => within(x, y, 30, 30, 12) || within(x, y, 90, 90, 12),
    );
    expect(traceMask(two, SIDE)).toHaveLength(2);
  });

  it("reaches the edge of the picture", () => {
    expect(overlap(paint((x, y) => x < 30 && y < 40))).toBeGreaterThan(0.95);
  });

  it("ignores specks, and has nothing to say about a blank sheet", () => {
    const speck = paint((x, y) => within(x, y, 50, 50, 20));
    speck[5 * SIDE + 5] = 255;
    expect(traceMask(speck, SIDE)).toHaveLength(1);
    expect(traceMask(new Uint8Array(SIDE * SIDE), SIDE)).toBeNull();
  });

  it("stays within what can be saved, however ragged the paint", () => {
    const ragged = paint((x, y) =>
      within(x, y, 64, 64, 40 + 8 * Math.sin(Math.atan2(y - 64, x - 64) * 60)),
    );
    const outline = traceMask(ragged, SIDE)!;
    expect(outline.length).toBeLessThanOrEqual(8);
    for (const ring of outline) {
      expect(ring.length).toBeLessThanOrEqual(400);
      expect(ring.length % 2).toBe(0);
    }
  });
});
