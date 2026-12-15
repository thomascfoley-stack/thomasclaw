import { fitRig, type AvatarRig, type Oval } from "~/lib/live-avatar/rig";

interface Size {
  width: number;
  height: number;
}

// The square of a photo that becomes the avatar's picture, in the photo's
// pixels.
export interface Frame {
  x: number;
  y: number;
  side: number;
}

// How tall a head should be in its picture: at least this much of it, and
// this much when the picture is cut around it, or less to keep its hands and
// ears in.
const SMALL = 0.4;
const SNUG = 0.62;
const LOOSE = 0.42;

// A square from the middle, a little above it in a tall photo, where faces
// tend to be.
export function middleFrame({ width, height }: Size): Frame {
  const side = Math.min(width, height);
  return { x: (width - side) / 2, y: (height - side) * 0.3, side };
}

// All of the photo, with room beside it.
export function wholeFrame({ width, height }: Size): Frame {
  const side = Math.max(width, height);
  return { x: (width - side) / 2, y: (height - side) / 2, side };
}

// Whether the head is all there and large enough in the frame that was looked
// at, so that it can stay as it is.
export function isFramed(photo: Size, seen: Frame, { head }: AvatarRig) {
  if (seen.side > Math.min(photo.width, photo.height)) return false;
  if (2 * Math.max(head.rx, head.ry) < SMALL) return false;
  // A head may end at the edge of the photo, but not at an edge of the frame
  // that there is more photo beyond.
  const cut = (middle: number, radius: number, from: number, full: number) =>
    (middle - radius < -0.01 && from > 1) ||
    (middle + radius > 1.01 && from + seen.side < full - 1);
  return (
    !cut(head.cx, head.rx, seen.x, photo.width) &&
    !cut(head.cy, head.ry, seen.y, photo.height)
  );
}

// The frame around the head that was found or marked in another one.
export function headFrame(photo: Size, seen: Frame, rig: AvatarRig): Frame {
  const { head } = rig;
  const most = Math.min(photo.width, photo.height);
  const tall = 2 * Math.max(head.rx, head.ry);
  const parts: Oval[] = [head, ...rig.sways];
  const x0 = Math.min(...parts.map(({ cx, rx }) => cx - rx));
  const x1 = Math.max(...parts.map(({ cx, rx }) => cx + rx));
  const y0 = Math.min(...parts.map(({ cy, ry }) => cy - ry));
  const y1 = Math.max(...parts.map(({ cy, ry }) => cy + ry));
  const wanted = Math.max(tall / SNUG, 1.06 * Math.max(x1 - x0, y1 - y0));
  const size = Math.min(wanted, tall / LOOSE);
  const side = Math.min(most, Math.max(1, size * seen.side));
  // Around everything if that fits, else around the head.
  const middle = (low: number, high: number, own: number) =>
    wanted > size ? own : (low + high) / 2;
  const place = (at: number, from: number, full: number) =>
    Math.min(full - side, Math.max(0, from + at * seen.side - side / 2));
  return {
    x: place(middle(x0, x1, head.cx), seen.x, photo.width),
    y: place(middle(y0, y1, head.cy), seen.y, photo.height),
    side,
  };
}

// The same shapes on another frame of the photo, without the ones that are no
// longer in the picture.
export function reframe(rig: AvatarRig, from: Frame, to: Frame): AvatarRig {
  const scale = from.side / to.side;
  const across = (x: number) => (from.x + x * from.side - to.x) / to.side;
  const down = (y: number) => (from.y + y * from.side - to.y) / to.side;
  const move = <T extends Oval>(oval: T): T => ({
    ...oval,
    cx: across(oval.cx),
    cy: down(oval.cy),
    rx: oval.rx * scale,
    ry: oval.ry * scale,
    ...(oval.outline && {
      outline: oval.outline.map((points) =>
        points.map((value, i) => (i % 2 === 0 ? across(value) : down(value))),
      ),
    }),
  });
  const seen = ({ cx, cy }: Oval) => cx > 0 && cx < 1 && cy > 0 && cy < 1;
  const keep = (oval: Oval | null) => {
    const moved = oval && move(oval);
    return moved && seen(moved) ? moved : null;
  };
  return fitRig({
    ...rig,
    head: move(rig.head),
    eyes: rig.eyes.map(move).filter(seen),
    mouth: keep(rig.mouth),
    nose: keep(rig.nose),
    sways: rig.sways
      .map((sway) => ({
        ...move(sway),
        ax: across(sway.ax),
        ay: down(sway.ay),
      }))
      .filter(seen),
  });
}

// Takes every part along with the head to where the user has put it, except
// for the ones they have placed themselves since `base`.
export function followHead(rig: AvatarRig, base: AvatarRig): AvatarRig {
  const wide = rig.head.rx / base.head.rx;
  const tall = rig.head.ry / base.head.ry;
  const across = (x: number) => rig.head.cx + (x - base.head.cx) * wide;
  const down = (y: number) => rig.head.cy + (y - base.head.cy) * tall;
  const follow = <T extends Oval>(oval: T, was: Oval | null | undefined): T =>
    oval.outline ||
    oval.cx !== was?.cx ||
    oval.cy !== was.cy ||
    oval.rx !== was.rx ||
    oval.ry !== was.ry
      ? oval
      : {
          ...oval,
          cx: across(oval.cx),
          cy: down(oval.cy),
          rx: oval.rx * wide,
          ry: oval.ry * tall,
        };
  return fitRig({
    ...rig,
    eyes: rig.eyes.map((eye, e) => follow(eye, base.eyes[e])),
    mouth: rig.mouth && follow(rig.mouth, base.mouth),
    nose: rig.nose && follow(rig.nose, base.nose),
    sways: rig.sways.map((sway, s) => {
      const moved = follow(sway, base.sways[s]);
      return moved === sway
        ? sway
        : { ...moved, ax: across(sway.ax), ay: down(sway.ay) };
    }),
  });
}
