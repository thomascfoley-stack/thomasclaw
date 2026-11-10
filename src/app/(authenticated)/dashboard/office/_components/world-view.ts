// Pure view math for the office canvas: how many device pixels to draw at,
// how far a replay has got, and when a wheel or pinch becomes a zoom step.

export const MAX_CANVAS_PIXELS = 6_000_000;

// Device pixels per CSS pixel for a map drawn at `cssScale`, capped so the
// canvas and its cached static layer stay under a pixel budget.
export function canvasDpr(
  mapW: number,
  mapH: number,
  cssScale: number,
  deviceDpr: number,
  maxPixels = MAX_CANVAS_PIXELS,
): number {
  const dpr = Math.min(Math.max(deviceDpr, 1), 2);
  const cssPixels = mapW * cssScale * mapH * cssScale;
  if (cssPixels <= 0) return dpr;
  const fit = Math.sqrt(maxPixels / cssPixels);
  return Math.max(0.5, Math.min(dpr, fit));
}

export const REPLAY_STEP_MS = 4_800;

export type ReplayProgress = { index: number; done: boolean };

// Live shows the newest line; a replay walks the lines once and stops on
// the last one.
export function replayProgress(
  lineCount: number,
  live: boolean,
  elapsedMs: number,
): ReplayProgress {
  if (lineCount <= 0) return { index: 0, done: true };
  if (live) return { index: lineCount - 1, done: false };
  const step = Math.floor(Math.max(0, elapsedMs) / REPLAY_STEP_MS);
  return { index: Math.min(step, lineCount - 1), done: step >= lineCount };
}

const WHEEL_STEP = 80;
const PINCH_STEP = 1.25;

// Wheel deltas add up until they are worth one zoom level, so a trackpad
// pinch (many small deltas) moves one level at a time.
export function wheelZoom(
  carried: number,
  deltaY: number,
): { steps: -1 | 0 | 1; carried: number } {
  const total = carried + deltaY;
  if (total <= -WHEEL_STEP) return { steps: 1, carried: 0 };
  if (total >= WHEEL_STEP) return { steps: -1, carried: 0 };
  return { steps: 0, carried: total };
}

// Two fingers moving apart or together by a quarter is one zoom level.
export function pinchZoom(startDistance: number, distance: number): -1 | 0 | 1 {
  if (startDistance <= 0 || distance <= 0) return 0;
  const ratio = distance / startDistance;
  if (ratio >= PINCH_STEP) return 1;
  if (ratio <= 1 / PINCH_STEP) return -1;
  return 0;
}
