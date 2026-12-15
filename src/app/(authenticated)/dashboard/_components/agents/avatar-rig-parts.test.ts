import { describe, expect, it } from "vitest";
import { DEFAULT_RIG, MAX_SWAYS, type AvatarRig } from "~/lib/live-avatar/rig";
import {
  addPart,
  canAdd,
  dragPart,
  listParts,
  removePart,
  renameSway,
  samePart,
} from "./avatar-rig-parts";

const BARE: AvatarRig = {
  ...DEFAULT_RIG,
  eyes: [],
  mouth: null,
  nose: null,
  sways: [],
};

describe("avatar rig parts", () => {
  it("lists every part of a rig, head first", () => {
    expect(listParts(DEFAULT_RIG).map((item) => item.label)).toEqual([
      "Head",
      "Left eye",
      "Right eye",
      "Mouth",
      "Nose",
      "Hair",
    ]);
    expect(listParts(BARE)).toHaveLength(1);
  });

  it("moves, widens and heightens the part that is dragged, and no other", () => {
    const eye = { kind: "eye", index: 1 } as const;
    const before = DEFAULT_RIG.eyes[1]!;
    const moved = dragPart(DEFAULT_RIG, eye, "move", 0.1, -0.05);
    expect(moved.eyes[1]?.cx).toBeCloseTo(before.cx + 0.1);
    expect(moved.eyes[1]?.cy).toBeCloseTo(before.cy - 0.05);
    expect(moved.eyes[0]).toEqual(DEFAULT_RIG.eyes[0]);
    expect(moved.head).toEqual(DEFAULT_RIG.head);
    expect(dragPart(DEFAULT_RIG, eye, "rx", 0.02, 9).eyes[1]).toEqual({
      ...before,
      rx: before.rx + 0.02,
    });
    expect(dragPart(DEFAULT_RIG, eye, "ry", 9, 0.01).eyes[1]?.ry).toBeCloseTo(
      before.ry + 0.01,
    );
  });

  it("takes a swaying part's anchor along when it moves, and moves it alone by its square", () => {
    const part = { kind: "sway", index: 0 } as const;
    const before = DEFAULT_RIG.sways[0]!;
    const moved = dragPart(DEFAULT_RIG, part, "move", 0.1, 0.1).sways[0]!;
    expect(moved.ax - moved.cx).toBeCloseTo(before.ax - before.cx);
    expect(moved.label).toBe(before.label);
    const anchored = dragPart(DEFAULT_RIG, part, "anchor", 0.1, 0).sways[0]!;
    expect(anchored.cx).toBe(before.cx);
    expect(anchored.ax).toBeCloseTo(before.ax + 0.1);
  });

  it("adds each kind of part once it has room, mirroring a second eye", () => {
    expect(canAdd(DEFAULT_RIG)).toEqual({
      eye: false,
      mouth: false,
      nose: false,
      sway: true,
    });
    expect(addPart(DEFAULT_RIG, "eye")).toBeNull();

    const one = addPart(BARE, "eye")!;
    const two = addPart(one.rig, "eye")!;
    const [left, right] = two.rig.eyes;
    expect(left!.cx + right!.cx).toBeCloseTo(2 * BARE.head.cx);
    expect(left!.cx).toBeLessThan(right!.cx);
    expect(two.part).toEqual({ kind: "eye", index: 1 });

    expect(addPart(BARE, "mouth")?.rig.mouth?.cy).toBeGreaterThan(BARE.head.cy);
    let rig = BARE;
    for (let i = 0; i < MAX_SWAYS; i += 1) rig = addPart(rig, "sway")!.rig;
    expect(addPart(rig, "sway")).toBeNull();
  });

  it("removes any part but the head, and renames a swaying one", () => {
    expect(removePart(DEFAULT_RIG, { kind: "mouth" }).mouth).toBeNull();
    expect(removePart(DEFAULT_RIG, { kind: "eye", index: 0 }).eyes).toEqual([
      DEFAULT_RIG.eyes[1],
    ]);
    expect(removePart(DEFAULT_RIG, { kind: "sway", index: 0 }).sways).toEqual(
      [],
    );
    expect(removePart(DEFAULT_RIG, { kind: "head" })).toBe(DEFAULT_RIG);
    expect(renameSway(DEFAULT_RIG, 0, "Left ear").sways[0]?.label).toBe(
      "Left ear",
    );
  });

  it("tells parts apart", () => {
    expect(samePart({ kind: "eye", index: 0 }, { kind: "eye", index: 0 })).toBe(
      true,
    );
    expect(samePart({ kind: "eye", index: 0 }, { kind: "eye", index: 1 })).toBe(
      false,
    );
    expect(samePart({ kind: "head" }, null)).toBe(false);
  });
});
