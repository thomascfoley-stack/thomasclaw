export type AvatarMood = "idle" | "working" | "alert";

// How far every moving part is from rest at one moment.
export interface AvatarPose {
  // Each eye: 0 open, 1 shut, below 0 wide.
  blink: readonly [number, number];
  // Where the eyes look, -1 to 1 each way.
  gazeX: number;
  gazeY: number;
  // 0 to 1.
  smile: number;
  open: number;
  // Which way the head is turned, -1 to 1 each way.
  turnX: number;
  turnY: number;
  // -1 to 1; a wiggle.
  nose: number;
  // -1 (lowered) to 1 (raised).
  brow: number;
  // One per swaying part, -1 to 1.
  sways: readonly number[];
}

export const REST_POSE: AvatarPose = {
  blink: [0, 0],
  gazeX: 0,
  gazeY: 0,
  smile: 0,
  open: 0,
  turnX: 0,
  turnY: 0,
  nose: 0,
  brow: 0,
  sways: [],
};

export interface PoseInput {
  // Seconds; any steadily rising clock.
  time: number;
  mood: AvatarMood;
  // Where the pointer is from the avatar, -1 to 1 each way, when it is near.
  look: { x: number; y: number } | null;
  // Pointed at: a full smile.
  beaming: boolean;
  sways: number;
  // How readily each swaying part waves, 0 to 1: above 0 only for hands.
  waves?: readonly number[];
  energy: number;
}

const TAU = Math.PI * 2;
// How much of the way to its new pose a face moves in one frame. Lids are
// left out: a blink has its own timing and must not lag.
const SETTLE = 0.3;
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
const ease = (value: number) => {
  const x = clamp(value, 0, 1);
  return x * x * (3 - 2 * x);
};

// 0 outside start..end, 1 inside, easing over `ramp` seconds at each end.
function during(at: number, start: number, end: number, ramp: number) {
  return ease((at - start) / ramp) * ease((end - at) / ramp);
}

// One blink starting at `start`: the lid drops fast and lifts slower.
function blinkAt(at: number, start: number) {
  const since = at - start;
  if (since <= 0 || since >= 0.27) return 0;
  if (since < 0.09) return ease(since / 0.09);
  if (since < 0.13) return 1;
  return ease((0.27 - since) / 0.14);
}

// A hand: it waves hello now and then, keeps waving when the user is needed
// or pointing at it, taps along while the agent works, and otherwise drifts.
function waveAt(input: PoseInput, index: number, ready: number) {
  const { time, mood } = input;
  const eager = mood === "alert" || input.beaming;
  const tapping = mood === "working" && !eager;
  const hello = eager
    ? 1
    : tapping
      ? 0
      : during((time + index * 5.3) % 11.9, 3.6, 6.4, 0.3);
  return (
    0.16 * Math.sin((time * TAU) / 4.3 + index * 2.1) +
    (tapping ? 0.16 * Math.sin((time * TAU) / 0.5 + index * 1.6) : 0) +
    0.84 * hello * ready * Math.sin(time * TAU * 1.6)
  );
}

// The pose at a moment. Nothing here is random: the loops have lengths
// that don't divide into each other, so the whole takes minutes to repeat.
// At rest the avatar blinks (sometimes twice), glances about, drifts its
// head, sniffs and now and then smiles; it reads along a line while its
// agent works and goes wide-eyed when the agent needs the user.
export function poseAt(input: PoseInput): AvatarPose {
  const { time, mood, look, energy } = input;

  const blinkClock = time % 6.4;
  const lid = Math.max(
    blinkAt(blinkClock, 2.95),
    blinkAt(blinkClock, 5.6),
    blinkAt(blinkClock, 5.95),
  );

  const glanceClock = time % 9.7;
  const left = during(glanceClock, 1.5, 3.0, 0.2);
  const upRight = during(glanceClock, 5.2, 6.8, 0.2);
  let gazeX = (0.75 * upRight - 0.85 * left) * Math.min(1, energy);
  let gazeY = (0.18 * left - 0.5 * upRight) * Math.min(1, energy);
  let turnX = 0.32 * Math.sin((time * TAU) / 11.3) * energy + 0.35 * gazeX;
  let turnY = 0.18 * Math.sin((time * TAU) / 8.1 + 1.3) * energy + 0.3 * gazeY;

  const grin = input.beaming ? 1 : during(time % 15.3, 11.3, 13.8, 0.5);
  let smile = 0.12 + 0.88 * grin;
  let open = 0.45 * grin;
  let brow = 0.5 * grin;
  let wide = 0;

  if (look) {
    gazeX = look.x;
    gazeY = look.y;
    turnX = 0.9 * look.x;
    turnY = 0.8 * look.y;
  }
  if (mood === "working" && !input.beaming) {
    gazeX = 0.8 * Math.sin((time * TAU) / 1.8);
    gazeY = 0.55;
    turnX = 0.25 * gazeX;
    turnY = 0.3;
    smile = 0.05;
    open = 0;
    brow = -0.6;
  }
  if (mood === "alert" && !input.beaming) {
    smile = 0;
    open = 0.9;
    brow = 1;
    wide = 0.35;
  }

  const sniff = during(time % 7.3, 2.9, 3.5, 0.12);
  const eye = lid > 0 ? lid : 0 - wide;
  return {
    blink: [eye, eye],
    gazeX: clamp(gazeX, -1, 1),
    gazeY: clamp(gazeY, -1, 1),
    smile,
    open,
    turnX: clamp(turnX, -1, 1),
    turnY: clamp(turnY, -1, 1),
    nose: Math.sin(time * TAU * 5) * sniff * Math.min(1, energy),
    brow,
    sways: Array.from({ length: input.sways }, (_, index) => {
      const ready = input.waves?.[index] ?? 0;
      const swing =
        ready > 0
          ? waveAt(input, index, ready)
          : 0.55 * Math.sin((time * TAU) / (3.1 + 0.7 * index) + index * 1.9) +
            0.3 * Math.sin((time * TAU) / (1.3 + 0.3 * index) + index) -
            0.5 * turnX;
      return clamp(swing * energy, -1, 1);
    }),
  };
}

// The pose to draw this frame: part of the way from the last one drawn to
// the one the clock asks for, so a change of mood, a hover or the pointer
// arriving eases in instead of snapping.
export function settlePose(from: AvatarPose, to: AvatarPose): AvatarPose {
  const mix = (a: number, b: number) => a + (b - a) * SETTLE;
  return {
    blink: [
      to.blink[0] < 0 || from.blink[0] < 0
        ? mix(from.blink[0], to.blink[0])
        : to.blink[0],
      to.blink[1] < 0 || from.blink[1] < 0
        ? mix(from.blink[1], to.blink[1])
        : to.blink[1],
    ],
    gazeX: mix(from.gazeX, to.gazeX),
    gazeY: mix(from.gazeY, to.gazeY),
    smile: mix(from.smile, to.smile),
    open: mix(from.open, to.open),
    turnX: mix(from.turnX, to.turnX),
    turnY: mix(from.turnY, to.turnY),
    nose: to.nose,
    brow: mix(from.brow, to.brow),
    sways: to.sways.map((value, index) =>
      mix(from.sways[index] ?? value, value),
    ),
  };
}
