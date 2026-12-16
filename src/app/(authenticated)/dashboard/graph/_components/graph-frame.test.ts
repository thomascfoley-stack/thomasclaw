import { describe, expect, it } from "vitest";
import { clearArea, frameAll, frameBox, type Size } from "./graph-frame";
import { project, viewProjection, type Vec3 } from "./space-math";

const PHONE: Size = { width: 390, height: 523 };
const SCREENS: Size[] = [
  PHONE,
  { width: 880, height: 660 },
  { width: 1800, height: 900 },
  { width: 320, height: 320 },
];

const three: Vec3[] = [
  [-70, 30, 10],
  [64, -35, -40],
  [10, 49, 66],
];
// A cloud, the same every time.
const many = Array.from({ length: 300 }, (_, i): Vec3 => {
  const angle = i * 2.399963;
  const y = 1 - (2 * (i + 0.5)) / 300;
  const ring = Math.sqrt(1 - y * y) * 220;
  return [Math.cos(angle) * ring, y * 150, Math.sin(angle) * ring];
});

function onScreen(points: Vec3[], size: Size) {
  const { camera } = frameAll(points, size);
  const matrix = viewProjection(camera, size.width / size.height, 0.5, 5000);
  return points.map(
    ([x, y, z]) => project(matrix, x, y, z, size.width, size.height)!,
  );
}

describe("frameAll", () => {
  it.each(SCREENS)("shows every dot in the clear part of %o", (size) => {
    const area = clearArea(size);
    for (const points of [three, many, [three[0]!]]) {
      for (const at of onScreen(points, size)) {
        expect(at.x).toBeGreaterThanOrEqual(area.left - 0.01);
        expect(at.x).toBeLessThanOrEqual(area.right + 0.01);
        expect(at.y).toBeGreaterThanOrEqual(area.top - 0.01);
        expect(at.y).toBeLessThanOrEqual(area.bottom + 0.01);
      }
    }
  });

  it("goes no further back than it must", () => {
    const area = clearArea(PHONE);
    const x = onScreen(many, PHONE).map((at) => at.x);
    expect(Math.min(...x)).toBeCloseTo(area.left);
    expect(Math.max(...x)).toBeCloseTo(area.right);
  });

  it("puts a lone dot in the middle of it, not in your face", () => {
    const area = clearArea(PHONE);
    const [at] = onScreen([[500, -20, 80]], PHONE);
    expect(at?.x).toBeCloseTo((area.left + area.right) / 2);
    expect(at?.y).toBeCloseTo((area.top + area.bottom) / 2);
    expect(at?.depth).toBeCloseTo(150);
  });
});

describe("frameBox", () => {
  it.each(SCREENS)("fits a box into the clear part of %o", (size) => {
    const area = clearArea(size);
    const box = { left: 32, right: size.width - 32, top: 40, bottom: 300 };
    const { ratio, x, y } = frameBox(box, size);
    // Where the flat graph then draws a point.
    const drawn = (px: number, py: number) => ({
      x: size.width / 2 + (px - x) / ratio,
      y: size.height / 2 + (py - y) / ratio,
    });
    const first = drawn(box.left, box.top);
    const last = drawn(box.right, box.bottom);
    expect(first.x).toBeGreaterThanOrEqual(area.left - 0.01);
    expect(first.y).toBeGreaterThanOrEqual(area.top - 0.01);
    expect(last.x).toBeLessThanOrEqual(area.right + 0.01);
    expect(last.y).toBeLessThanOrEqual(area.bottom + 0.01);
  });
});
