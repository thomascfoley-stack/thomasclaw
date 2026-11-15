import { seedOffset } from "./space-layout";

// The star field behind the graph: fixed directions on the sky with a
// brightness and a size in pixels, the same every time. Most are faint and
// small; a few are brighter. They are backdrop only: none is an entity.
export const STAR_COUNT = 4200;

export function createStars(count = STAR_COUNT): Float32Array {
  const stars = new Float32Array(count * 5);
  for (let i = 0; i < count; i++) {
    const [x, y, z] = seedOffset(`star:${i}`);
    const length = Math.hypot(x, y, z) || 1;
    // The same hash, read as a number between 0 and 1.
    const roll = Math.abs(seedOffset(`star-size:${i}`)[1]);
    const bright = roll * roll;
    stars[i * 5] = x / length;
    stars[i * 5 + 1] = y / length;
    stars[i * 5 + 2] = z / length;
    stars[i * 5 + 3] = 0.34 + 0.66 * bright;
    stars[i * 5 + 4] = 1.4 + 1.8 * bright;
  }
  return stars;
}
