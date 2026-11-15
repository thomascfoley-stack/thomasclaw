import { describe, expect, it } from "vitest";
import {
  aim,
  distance,
  forwardOf,
  nearestAngle,
  orbit,
  project,
  rayThrough,
  viewProjection,
  type Camera,
  type Vec3,
} from "./space-math";

const camera: Camera = { position: [0, 0, 100], yaw: 0, pitch: 0 };
const matrix = viewProjection(camera, 800 / 600, 0.5, 5000);

describe("space camera", () => {
  it("puts the point it looks at in the middle of the screen", () => {
    const at = project(matrix, 0, 0, 0, 800, 600);
    expect(at?.x).toBeCloseTo(400);
    expect(at?.y).toBeCloseTo(300);
    expect(at?.depth).toBeCloseTo(100);
  });

  it("draws right to the right and up above", () => {
    const right = project(matrix, 20, 0, 0, 800, 600);
    const up = project(matrix, 0, 20, 0, 800, 600);
    expect(right!.x).toBeGreaterThan(400);
    expect(right!.y).toBeCloseTo(300);
    expect(up!.y).toBeLessThan(300);
  });

  it("drops what is behind the camera", () => {
    expect(project(matrix, 0, 0, 200, 800, 600)).toBeNull();
  });

  it("aims at a point so that it lands mid-screen", () => {
    const from: Vec3 = [30, -40, 90];
    const target: Vec3 = [-70, 25, -10];
    const looking = { position: from, ...aim(from, target) };
    const m = viewProjection(looking, 1, 0.5, 5000);
    const at = project(m, target[0], target[1], target[2], 500, 500);
    expect(at?.x).toBeCloseTo(250, 3);
    expect(at?.y).toBeCloseTo(250, 3);
    expect(at?.depth).toBeCloseTo(distance(from, target), 3);
  });

  it("sends a ray through the cursor to where that point is drawn", () => {
    const dir = rayThrough(camera, 610, 140, 800, 600);
    const point: Vec3 = [
      camera.position[0] + dir[0] * 80,
      camera.position[1] + dir[1] * 80,
      camera.position[2] + dir[2] * 80,
    ];
    const at = project(matrix, point[0], point[1], point[2], 800, 600);
    expect(at?.x).toBeCloseTo(610, 3);
    expect(at?.y).toBeCloseTo(140, 3);
  });

  it("orbits around the point ahead and keeps it ahead", () => {
    const turned = orbit(camera, 0.6, -0.3, 100);
    const f = forwardOf(turned.yaw, turned.pitch);
    expect(turned.position[0] + f[0] * 100).toBeCloseTo(0);
    expect(turned.position[1] + f[1] * 100).toBeCloseTo(0);
    expect(turned.position[2] + f[2] * 100).toBeCloseTo(0);
    expect(distance(turned.position, [0, 0, 0])).toBeCloseTo(100);
  });

  it("looks around in place with no pivot, and never flips over", () => {
    const turned = orbit(camera, 0.4, 9, 0);
    expect(turned.position).toEqual(camera.position);
    expect(turned.pitch).toBeLessThan(Math.PI / 2);
  });

  it("turns the short way round", () => {
    expect(nearestAngle(3, -3)).toBeCloseTo(-3 + Math.PI * 2);
    expect(nearestAngle(0.2, 0.5)).toBeCloseTo(0.5);
  });
});
