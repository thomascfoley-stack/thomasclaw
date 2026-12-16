// Which names to draw in the 3D graph. A name takes the space its text
// covers; the focused entity and its neighbours always get theirs, the rest
// go nearest-and-biggest first and are skipped where they would overlap, so
// walking toward a cloud reveals its names instead of stacking them.
export interface LabelCandidate {
  id: string;
  // Where the entity is on screen, and its drawn radius in pixels: how near
  // and how strong it is.
  x: number;
  y: number;
  size: number;
  // The width of its name as drawn.
  width: number;
  forced: boolean;
}

export const LABEL_HEIGHT = 16;
export const LABEL_GAP = 5;
export const MAX_LABEL_OFFSET = 40;
export const MIN_LABEL_SIZE = 3.2;
export const MAX_LABELS = 70;

export interface LabelBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

// Where the name starts: just right of the entity's dot, or so that it ends just
// left of it when it would run past `limit` and the dot is nearer to that side.
export function labelLeft(
  candidate: { x: number; size: number; width: number },
  limit: number,
): number {
  const gap = Math.min(candidate.size, MAX_LABEL_OFFSET) + LABEL_GAP;
  const right = candidate.x + gap;
  return right + candidate.width > limit && candidate.x > limit / 2
    ? candidate.x - gap - candidate.width
    : right;
}

function boxOf(candidate: LabelCandidate, limit: number): LabelBox {
  const left = labelLeft(candidate, limit);
  return {
    left,
    right: left + candidate.width,
    top: candidate.y - LABEL_HEIGHT / 2,
    bottom: candidate.y + LABEL_HEIGHT / 2,
  };
}

function overlaps(a: LabelBox, b: LabelBox): boolean {
  return (
    a.left < b.right + LABEL_GAP &&
    b.left < a.right + LABEL_GAP &&
    a.top < b.bottom &&
    b.top < a.bottom
  );
}

// The same box, moved up until it is clear of the others.
export function liftClear(
  box: LabelBox,
  others: readonly LabelBox[],
): LabelBox {
  const height = box.bottom - box.top;
  let lifted = box;
  for (;;) {
    const hit = others.find((other) => overlaps(lifted, other));
    if (!hit) return lifted;
    lifted = { ...lifted, top: hit.top - height, bottom: hit.top };
  }
}

export function pickLabels(
  candidates: LabelCandidate[],
  width: number,
  height: number,
  // Screen areas already spoken for (the kinds' names): only a forced name
  // may cross one.
  reserved: readonly LabelBox[] = [],
  // How far right a name may run.
  limit = width,
): LabelCandidate[] {
  const boxes: LabelBox[] = [...reserved];
  const picked: LabelCandidate[] = [];
  const ordered = [...candidates].sort(
    (a, b) => Number(b.forced) - Number(a.forced) || b.size - a.size,
  );
  for (const candidate of ordered) {
    if (picked.length >= MAX_LABELS) break;
    if (
      candidate.x < 0 ||
      candidate.y < 0 ||
      candidate.x > width ||
      candidate.y > height
    ) {
      continue;
    }
    if (!candidate.forced && candidate.size < MIN_LABEL_SIZE) continue;
    const box = boxOf(candidate, limit);
    if (!candidate.forced && boxes.some((other) => overlaps(box, other))) {
      continue;
    }
    boxes.push(box);
    picked.push(candidate);
  }
  return picked;
}
