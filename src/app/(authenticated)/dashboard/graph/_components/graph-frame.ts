import {
  add,
  aim,
  dot,
  forwardOf,
  pixelScale,
  rightOf,
  upOf,
  type Camera,
  type Vec3,
} from "./space-math";

export interface Size {
  width: number;
  height: number;
}

// How much of the graph lies under something at each edge, in pixels: the
// search on top, the key and the hint below, the buttons on the right. What the
// graph opens with keeps clear of it.
const COVERED = { top: 72, right: 72, bottom: 96, left: 28 };
// However small the graph is drawn, this much is left of it.
const LEAST_CLEAR = 80;

export interface Area {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export function clearArea({ width, height }: Size): Area {
  return {
    left: COVERED.left,
    right: Math.max(COVERED.left + LEAST_CLEAR, width - COVERED.right),
    top: COVERED.top,
    bottom: Math.max(COVERED.top + LEAST_CLEAR, height - COVERED.bottom),
  };
}

// The 3D overview looks at everything from slightly above.
const OVERVIEW = aim([0, 0.28, 1.25], [0, 0, 0]);
// Nearer than this a few dots would fill the screen.
const NEAREST = 150;

// One screen direction: how far back the camera has to be for every point to
// fall between two limits, and where it then has to stand. `at` is each point's
// place in that direction, `ahead` how far in front of the origin it is, and a
// limit how far off the middle one may be for each unit of depth.
function fitAxis(at: number[], ahead: number[], low: number, high: number) {
  let least = Infinity;
  let most = -Infinity;
  at.forEach((value, i) => {
    least = Math.min(least, value - low * ahead[i]!);
    most = Math.max(most, value - high * ahead[i]!);
  });
  return {
    back: (most - least) / (high - low),
    offset: (back: number) => (most + least - (high + low) * back) / 2,
  };
}

// The camera that shows all these points in the clear part of the screen, as
// large as it can, and how far it stands from the origin.
export function frameAll(
  points: readonly Vec3[],
  size: Size,
): { camera: Camera; back: number } {
  const { yaw, pitch } = OVERVIEW;
  const forward = forwardOf(yaw, pitch);
  const right = rightOf(yaw);
  const up = upOf(yaw, pitch);
  const scale = pixelScale(size.height);
  const area = clearArea(size);
  const seen = points.length > 0 ? points : [[0, 0, 0] as const];
  const ahead = seen.map((point) => dot(point, forward));
  const across = fitAxis(
    seen.map((point) => dot(point, right)),
    ahead,
    (area.left - size.width / 2) / scale,
    (area.right - size.width / 2) / scale,
  );
  const upward = fitAxis(
    seen.map((point) => dot(point, up)),
    ahead,
    (size.height / 2 - area.bottom) / scale,
    (size.height / 2 - area.top) / scale,
  );
  const nearest = ahead.reduce((least, d) => Math.min(least, d), Infinity);
  const back = Math.max(across.back, upward.back, NEAREST - nearest);
  let position = add([0, 0, 0], forward, -back);
  position = add(position, right, across.offset(back));
  position = add(position, up, upward.offset(back));
  return { camera: { position, yaw, pitch }, back };
}

// The same for the flat graph: how many times smaller this box has to be drawn
// to fit the clear part, and the point that then belongs in the middle.
export function frameBox(
  box: Area,
  size: Size,
): { ratio: number; x: number; y: number } {
  const area = clearArea(size);
  const ratio = Math.max(
    1,
    (box.right - box.left) / (area.right - area.left),
    (box.bottom - box.top) / (area.bottom - area.top),
  );
  return {
    ratio,
    x:
      (box.left + box.right) / 2 +
      (size.width / 2 - (area.left + area.right) / 2) * ratio,
    y:
      (box.top + box.bottom) / 2 +
      (size.height / 2 - (area.top + area.bottom) / 2) * ratio,
  };
}
