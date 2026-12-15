import { describe, expect, it } from "vitest";
import { boxOf, ovalRing, type Outline } from "./outline";
import { evenOutline, gripNear, gripsOf, pullOutline } from "./reshape";

const eye: Outline = [ovalRing({ cx: 0.4, cy: 0.5, rx: 0.08, ry: 0.05 })];
const at = (
  outline: Outline,
  { ring, point }: ReturnType<typeof gripNear>,
) => ({
  x: outline[ring]![point * 2]!,
  y: outline[ring]![point * 2 + 1]!,
});

describe("shaping an outline by hand", () => {
  it("spreads the points evenly without changing the shape", () => {
    const square: Outline = [[0.2, 0.2, 0.6, 0.2, 0.6, 0.6, 0.2, 0.6]];
    const even = evenOutline(square, null);
    expect(even[0]!.length).toBeGreaterThan(60);
    const { x0, y0, x1, y1 } = boxOf(even);
    for (const [value, was] of [
      [x0, 0.2],
      [y0, 0.2],
      [x1, 0.6],
      [y1, 0.6],
    ] as const)
      expect(value).toBeCloseTo(was, 2);
    const gaps = Array.from({ length: even[0]!.length / 2 - 1 }, (_, i) =>
      Math.hypot(
        even[0]![i * 2 + 2]! - even[0]![i * 2]!,
        even[0]![i * 2 + 3]! - even[0]![i * 2 + 1]!,
      ),
    );
    expect(Math.max(...gaps)).toBeLessThan(1.5 * Math.min(...gaps) + 0.002);
  });

  it("starts where it was last pulled, so that dot stays under the finger", () => {
    const even = evenOutline(eye, { x: 0.48, y: 0.5 });
    expect(at(even, gripsOf(even, 0.06)[0]!).x).toBeCloseTo(0.48, 3);
    expect(at(even, gripsOf(even, 0.06)[0]!).y).toBeCloseTo(0.5, 3);
  });

  it("shows more dots the closer the picture is looked at", () => {
    const even = evenOutline(eye, null);
    const far = gripsOf(even, 0.06).length;
    expect(far).toBeGreaterThanOrEqual(6);
    expect(gripsOf(even, 0.02).length).toBeGreaterThan(2 * far);
    expect(new Set(gripsOf(even, 0.001).map(({ point }) => point)).size).toBe(
      28,
    );
  });

  it("pulls only the piece of edge that was taken hold of", () => {
    const even = evenOutline(eye, null);
    const grip = gripNear(even, 0.4, 0.55);
    const pulled = pullOutline(even, grip, 0, 0.04, 0.08);
    const moved = at(pulled, grip);
    expect(moved.y).toBeCloseTo(at(even, grip).y + 0.04, 5);
    expect(moved.x).toBeCloseTo(at(even, grip).x, 5);
    // The top of the eye stays exactly where it was, and so does its width.
    const top = gripNear(even, 0.4, 0.45);
    expect(at(pulled, top)).toEqual(at(even, top));
    expect(boxOf(pulled).x0).toBeCloseTo(boxOf(even).x0, 5);
    // Smoothly: no two neighbours end up far apart.
    const ring = pulled[0]!;
    for (let i = 0; i + 3 < ring.length; i += 2)
      expect(
        Math.hypot(ring[i + 2]! - ring[i]!, ring[i + 3]! - ring[i + 1]!),
      ).toBeLessThan(0.02);
  });

  it("leaves other rings alone and stays on the picture", () => {
    const hole = ovalRing({ cx: 0.4, cy: 0.5, rx: 0.02, ry: 0.02 });
    const both = evenOutline([eye[0]!, hole], null);
    const grip = gripNear(both, 0.32, 0.5);
    const pulled = pullOutline(both, grip, -2, 0, 0.05);
    expect(grip.ring).toBe(0);
    expect(pulled[1]).toEqual(both[1]);
    expect(boxOf(pulled).x0).toBe(0);
  });
});
