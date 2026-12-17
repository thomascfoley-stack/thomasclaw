import { animFrame, drawFrame, loadAtlas, pick } from "./atlas";
import { drawRects, handProps, mirror, type AvatarState } from "./sprites";

// The people of the office who are not one of your agents (those look like
// themselves: agent-sprites.ts, avatar-sprites.ts):
// "You", feed bots and Claude. One hand-drawn body in a handful
// of looks, each name always getting the same one, with the walk, idle
// and seated-typing animations the art ships.

export type StaffLook = { sprite: string; variant?: string };

const LOOKS: readonly StaffLook[] = [
  { sprite: "staff" },
  { sprite: "staff", variant: "marshall" },
  { sprite: "staff", variant: "ada" },
  { sprite: "staff", variant: "juno" },
  { sprite: "staff-b" },
  { sprite: "staff-b", variant: "ada" },
  { sprite: "staff-b", variant: "juno" },
  { sprite: "staff-b", variant: "wren" },
];

export const PLAYER_LOOK: StaffLook = { sprite: "staff", variant: "theo" };
export const STAFF_HEIGHT = 29;

export function staffLook(name: string): StaffLook {
  return pick(LOOKS, `staff:${name}`) ?? { sprite: "staff" };
}

function key(look: StaffLook, frame: string): string {
  const name = look.variant ? `${look.sprite}@${look.variant}` : look.sprite;
  return `${name}/${frame}`;
}

// Draws a person with their feet at (fx, fy) in world pixels.
export function drawStaff(
  ctx: CanvasRenderingContext2D,
  s: number,
  look: StaffLook,
  fx: number,
  fy: number,
  st: AvatarState,
) {
  const x = fx - 8;
  const y = fy - STAFF_HEIGHT;
  const facing = st.dir === "up" ? "up" : st.dir === "down" ? "down" : "side";
  const flip = st.dir === "left";
  if (st.pose === "sleep") {
    // In bed: the head on the pillow, the rest under the blanket.
    ctx.save();
    ctx.beginPath();
    ctx.rect(
      Math.round(x * s),
      Math.round((fy - 24) * s),
      Math.round(16 * s),
      Math.round(13 * s),
    );
    ctx.clip();
    drawFrame(ctx, s, key(look, "idle-down-0"), x, fy - 24);
    ctx.restore();
    return;
  }
  if (st.pose === "walk") {
    const frame = animFrame(look.sprite, `walk-${facing}`, st.t * 1.6);
    drawFrame(ctx, s, key(look, frame), x, y, flip);
    return;
  }
  if (st.pose === "sit") {
    const frame =
      st.dir === "up"
        ? st.status === "working"
          ? animFrame(look.sprite, "sit-up", st.t * 1.5)
          : "sit-up-0"
        : animFrame(look.sprite, "sit-down", st.t / 3);
    drawFrame(ctx, s, key(look, frame), x, y);
    return;
  }
  const frame = animFrame(look.sprite, `idle-${facing}`, st.t / 2);
  drawFrame(ctx, s, key(look, frame), x, y, flip);
  const props = handProps(st.pose, st.t, "#3c678a", "#f5d4b4");
  if (props.length) {
    drawRects(
      ctx,
      s,
      fx - 6,
      fy - 19,
      st.dir === "right" ? mirror(props) : props,
    );
  }
}

// The bust for a bot's detail panel: the standing sprite, blinking.
export function drawStaffPortrait(
  ctx: CanvasRenderingContext2D,
  look: StaffLook,
  t: number,
  away: boolean,
) {
  void loadAtlas();
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.imageSmoothingEnabled = false;
  const s = ctx.canvas.width / 20;
  ctx.globalAlpha = away ? 0.45 : 1;
  drawFrame(
    ctx,
    s,
    key(look, animFrame(look.sprite, "idle-down", t / 2)),
    2,
    -6,
  );
  ctx.globalAlpha = 1;
}
