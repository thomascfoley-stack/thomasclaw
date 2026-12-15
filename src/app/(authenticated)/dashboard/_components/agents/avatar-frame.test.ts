import { describe, expect, it } from "vitest";
import { DEFAULT_RIG, type AvatarRig } from "~/lib/live-avatar/rig";
import {
  followHead,
  headFrame,
  isFramed,
  middleFrame,
  reframe,
  wholeFrame,
} from "./avatar-frame";

const PHOTO = { width: 1600, height: 900 };
const oval = (cx: number, cy: number, rx: number, ry: number) => ({
  cx,
  cy,
  rx,
  ry,
});
// A face whose marks were made on some frame.
const face = (head: AvatarRig["head"]): AvatarRig => ({
  ...DEFAULT_RIG,
  head,
  sways: [],
});

describe("avatar frame", () => {
  it("starts with the middle of a photo, a little above it in a tall one", () => {
    expect(middleFrame(PHOTO)).toEqual({ x: 350, y: 0, side: 900 });
    const tall = middleFrame({ width: 900, height: 1600 });
    expect(tall).toEqual({ x: 0, y: 210, side: 900 });
    expect(wholeFrame(PHOTO)).toEqual({ x: 0, y: -350, side: 1600 });
  });

  it("leaves a picture alone when the head is all there and large enough", () => {
    const seen = middleFrame(PHOTO);
    expect(isFramed(PHOTO, seen, face(oval(0.5, 0.5, 0.3, 0.4)))).toBe(true);
    // It may run off the photo itself, but not off the part that was cut out.
    expect(isFramed(PHOTO, seen, face(oval(0.5, 0.9, 0.3, 0.4)))).toBe(true);
    expect(isFramed(PHOTO, seen, face(oval(0.05, 0.5, 0.3, 0.4)))).toBe(false);
    expect(isFramed(PHOTO, seen, face(oval(0.5, 0.5, 0.1, 0.12)))).toBe(false);
    expect(
      isFramed(PHOTO, wholeFrame(PHOTO), face(oval(0.5, 0.5, 0.3, 0.4))),
    ).toBe(false);
  });

  it("cuts out a small face at the side of a photo, inside its edges", () => {
    const seen = wholeFrame(PHOTO);
    // 60 pixels around 1500, 200 in the photo.
    const rig = face(oval(1500 / 1600, 550 / 1600, 60 / 1600, 60 / 1600));
    const frame = headFrame(PHOTO, seen, rig);
    expect(frame.side).toBeGreaterThan(150);
    expect(frame.side).toBeLessThan(260);
    expect(frame.x + frame.side).toBeLessThanOrEqual(1600.001);
    const moved = reframe(rig, seen, frame);
    expect(frame.x + moved.head.cx * frame.side).toBeCloseTo(1500, 0);
    expect(frame.y + moved.head.cy * frame.side).toBeCloseTo(200, 0);
    expect(moved.head.rx * frame.side).toBeCloseTo(60, 0);
    expect(isFramed(PHOTO, frame, moved)).toBe(true);
  });

  it("makes room for ears and hands, but not so much that the face is lost", () => {
    const seen = middleFrame(PHOTO);
    const small = face(oval(0.5, 0.4, 0.08, 0.1));
    const hand = {
      label: "Hand",
      ...oval(0.73, 0.4, 0.04, 0.05),
      ax: 0.6,
      ay: 0.5,
    };
    const waving = { ...small, sways: [hand] };
    const frame = headFrame(PHOTO, seen, waving);
    expect(frame.side).toBeGreaterThan(headFrame(PHOTO, seen, small).side);
    expect(reframe(waving, seen, frame).sways).toHaveLength(1);
    const far = { ...small, sways: [{ ...hand, cx: 0.95 }] };
    const near = headFrame(PHOTO, seen, far);
    expect(reframe(far, seen, near).sways).toHaveLength(0);
    expect(reframe(far, seen, near).head.ry).toBeGreaterThan(0.2);
  });

  it("brings what was drawn along when the picture is cut anew", () => {
    const drawn = {
      ...DEFAULT_RIG,
      nose: {
        ...oval(0.5, 0.5, 0.1, 0.1),
        outline: [[0.4, 0.4, 0.6, 0.4, 0.5, 0.6]],
      },
    };
    const from = { x: 0, y: 0, side: 100 };
    const moved = reframe(drawn, from, { x: 25, y: 25, side: 50 });
    expect(moved.nose?.outline?.[0]).toEqual([0.3, 0.3, 0.7, 0.3, 0.5, 0.7]);
  });

  it("takes the face along with the head, except for parts already placed", () => {
    const eye = oval(0.7, 0.3, 0.03, 0.02);
    const mine: AvatarRig = {
      ...DEFAULT_RIG,
      head: oval(0.8, 0.3, 0.15, 0.18),
      eyes: [DEFAULT_RIG.eyes[0]!, eye],
    };
    const moved = followHead(mine, DEFAULT_RIG);
    expect(moved.eyes[1]).toEqual(eye);
    expect(moved.eyes[0]?.cx).toBeCloseTo(0.8 - 0.11 / 2);
    expect(moved.eyes[0]?.rx).toBeCloseTo(0.055 / 2);
    expect(moved.mouth?.cy).toBeCloseTo(0.3 + 0.17 / 2);
    expect(moved.sways[0]?.ax).toBeCloseTo(0.8);
  });
});
