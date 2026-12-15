import { describe, expect, it } from "vitest";
import { boxOf } from "~/lib/live-avatar/outline";
import {
  cutOrder,
  DEFAULT_RIG,
  MAX_SWAYS,
  type AvatarRig,
} from "~/lib/live-avatar/rig";
import {
  addPart,
  bringToFront,
  canAdd,
  clearOutline,
  dragPart,
  listParts,
  partAt,
  removePart,
  renameSway,
  samePart,
  setOutline,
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

  it("gives every moving part that is added a name of its own", () => {
    const one = addPart(DEFAULT_RIG, "sway")!.rig;
    const two = addPart(one, "sway")!.rig;
    expect(two.sways.map(({ label }) => label)).toEqual([
      "Hair",
      "Moving part",
      "Moving part 2",
    ]);
  });

  it("moves and resizes the part that is dragged, and no other", () => {
    const eye = { kind: "eye", index: 1 } as const;
    const before = DEFAULT_RIG.eyes[1]!;
    const moved = dragPart(DEFAULT_RIG, eye, "move", 0.1, -0.05);
    expect(moved.eyes[1]?.cx).toBeCloseTo(before.cx + 0.1);
    expect(moved.eyes[1]?.cy).toBeCloseTo(before.cy - 0.05);
    expect(moved.eyes[0]).toEqual(DEFAULT_RIG.eyes[0]);
    expect(moved.head).toEqual(DEFAULT_RIG.head);
    // A corner goes where it is dragged; the one across from it stays.
    const wide = dragPart(DEFAULT_RIG, eye, "se", 0.02, 0.01).eyes[1]!;
    expect(wide.cx + wide.rx).toBeCloseTo(before.cx + before.rx + 0.02);
    expect(wide.cy + wide.ry).toBeCloseTo(before.cy + before.ry + 0.01);
    expect(wide.cx - wide.rx).toBeCloseTo(before.cx - before.rx);
    expect(wide.cy - wide.ry).toBeCloseTo(before.cy - before.ry);
    const up = dragPart(DEFAULT_RIG, eye, "nw", 0, -0.01).eyes[1]!;
    expect(up.cy - up.ry).toBeCloseTo(before.cy - before.ry - 0.01);
    expect(up.cy + up.ry).toBeCloseTo(before.cy + before.ry);
    expect(up.rx).toBeCloseTo(before.rx);
  });

  it("takes a swaying part's anchor along when it moves, and moves it alone by its diamond", () => {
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
      hand: true,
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

  it("finds the smallest part at a place on the picture", () => {
    expect(partAt(DEFAULT_RIG, 0.39, 0.45)).toEqual({ kind: "eye", index: 0 });
    expect(partAt(DEFAULT_RIG, 0.5, 0.57)).toEqual({ kind: "nose" });
    expect(partAt(DEFAULT_RIG, 0.5, 0.2)).toEqual({ kind: "sway", index: 0 });
    // Only the head is there.
    expect(partAt(DEFAULT_RIG, 0.3, 0.6)).toBeNull();
    // An exact shape counts, not the box around it.
    const nose = {
      ...DEFAULT_RIG.nose!,
      outline: [[0.45, 0.53, 0.55, 0.53, 0.45, 0.61]],
    };
    const drawn = { ...DEFAULT_RIG, nose };
    expect(partAt(drawn, 0.46, 0.55)).toEqual({ kind: "nose" });
    expect(partAt(drawn, 0.54, 0.6)).toBeNull();
  });

  describe("with an exact outline", () => {
    const nose = { kind: "nose" } as const;
    const hair = { kind: "sway", index: 0 } as const;
    // An L, which no oval could follow.
    const shape = [
      [0.4, 0.4, 0.5, 0.4, 0.5, 0.55, 0.6, 0.55, 0.6, 0.6, 0.4, 0.6],
    ];
    const drawn = setOutline(DEFAULT_RIG, nose, shape, true);

    it("keeps the outline, and the box around it as the part's place", () => {
      expect(drawn.nose?.outline).toEqual(shape);
      expect(drawn.nose?.cx).toBeCloseTo(0.5);
      expect(drawn.nose?.ry).toBeCloseTo(0.1);
      expect(clearOutline(drawn, nose).nose?.outline).toBeUndefined();
    });

    it("moves and stretches with the part, and stays inside the picture", () => {
      const moved = dragPart(drawn, nose, "move", 0.1, 0).nose!;
      expect(boxOf(moved.outline!).x0).toBeCloseTo(0.5);
      const pushed = dragPart(drawn, nose, "move", 5, 0).nose!;
      expect(boxOf(pushed.outline!).x1).toBeCloseTo(1);
      expect(pushed.rx).toBeCloseTo(0.1);
      const wide = dragPart(drawn, nose, "ne", 0.2, 0).nose!;
      const box = boxOf(wide.outline!);
      expect(box.x0).toBeCloseTo(0.4);
      expect(box.x1 - box.x0).toBeCloseTo(0.4);
      expect(box.y1 - box.y0).toBeCloseTo(0.2);
    });

    it("hangs a newly traced moving part from its side nearest the head", () => {
      const ear = setOutline(
        DEFAULT_RIG,
        hair,
        [[0.8, 0.4, 0.95, 0.5, 0.8, 0.6]],
        true,
      ).sways[0]!;
      expect(ear.ax).toBeCloseTo(0.8);
      const painted = setOutline(DEFAULT_RIG, hair, shape, false).sways[0]!;
      expect(painted.ax).toBe(DEFAULT_RIG.sways[0]!.ax);
    });

    it("has the nose in front until another part is brought there", () => {
      const both = setOutline(drawn, hair, shape, true);
      expect(cutOrder(drawn)).toEqual([nose]);
      expect(cutOrder(both)).toEqual([hair, nose]);
      expect(cutOrder(bringToFront(both, hair))).toEqual([nose, hair]);
    });

    it("puts a shape drawn after that where it usually goes", () => {
      const sway = (label: string, outline?: number[][]) => ({
        ...DEFAULT_RIG.sways[0]!,
        label,
        outline,
      });
      const ring = [[0.4, 0.4, 0.6, 0.4, 0.5, 0.6]];
      const rig: AvatarRig = {
        ...BARE,
        nose: { ...DEFAULT_RIG.nose!, outline: ring },
        sways: [sway("Hair", ring), sway("Ear", ring), sway("Tail")],
      };
      const hair = { kind: "sway" as const, index: 0 };
      const ear = { kind: "sway" as const, index: 1 };
      const tail = { kind: "sway" as const, index: 2 };
      const raised = bringToFront(rig, ear);
      const drawn = setOutline(raised, tail, ring, true);
      expect(cutOrder(drawn)).toEqual([hair, tail, { kind: "nose" }, ear]);
      const both = bringToFront(drawn, hair);
      expect(cutOrder(both).slice(-2)).toEqual([ear, hair]);
    });

    it("adds a hand on each side, hung from the end nearest the body", () => {
      const one = addPart(DEFAULT_RIG, "hand")!;
      const two = addPart(one.rig, "hand")!;
      expect(two.rig.sways.slice(1).map((sway) => sway.label)).toEqual([
        "Right hand",
        "Left hand",
      ]);
      expect(canAdd(two.rig).hand).toBe(false);

      // An arm reaching up and out from beside the neck.
      const arm = [[0.7, 0.9, 0.9, 0.5, 0.95, 0.5, 0.78, 0.95]];
      const drawn = setOutline(one.rig, one.part, arm, true);
      const hand = drawn.sways[1]!;
      expect(hand.ax).toBeGreaterThan(0.68);
      expect(hand.ax).toBeLessThan(0.8);
      expect(hand.ay).toBeGreaterThan(0.85);

      // It follows the shape as that grows, until the user moves it.
      const longer = [[0.62, 0.9, 0.9, 0.5, 0.95, 0.5, 0.7, 0.95]];
      const grown = setOutline(drawn, one.part, longer, false).sways[1]!;
      expect(grown.ax).toBeLessThan(hand.ax);
      const moved = dragPart(drawn, one.part, "anchor", 0.1, -0.1);
      const kept = setOutline(moved, one.part, longer, false).sways[1]!;
      expect(kept.ax).toBeCloseTo(hand.ax + 0.1);
    });
  });
});
