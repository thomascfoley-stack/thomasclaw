import { describe, expect, it } from "vitest";
import {
  labelLeft,
  liftClear,
  pickLabels,
  type LabelCandidate,
} from "./space-labels";

const at = (
  id: string,
  x: number,
  y: number,
  size: number,
  forced = false,
): LabelCandidate => ({ id, x, y, size, width: 80, forced });

it("stacks the kinds' names instead of printing one over another", () => {
  const box = (left: number, top: number) => ({
    left,
    right: left + 60,
    top,
    bottom: top + 20,
  });
  const first = box(100, 200);
  const second = liftClear(box(120, 210), [first]);
  expect(second).toMatchObject({ left: 120, top: 180, bottom: 200 });
  expect(liftClear(box(90, 195), [first, second])).toMatchObject({ top: 160 });
  expect(liftClear(box(300, 200), [first])).toEqual(box(300, 200));
});

describe("pickLabels", () => {
  it("keeps the bigger of two names that would overlap", () => {
    const picked = pickLabels(
      [at("small", 100, 100, 5), at("big", 110, 104, 9)],
      800,
      600,
    );
    expect(picked.map((l) => l.id)).toEqual(["big"]);
  });

  it("keeps both when their text doesn't touch", () => {
    const picked = pickLabels(
      [at("a", 100, 100, 5), at("b", 100, 130, 5), at("c", 300, 100, 5)],
      800,
      600,
    );
    expect(picked.map((l) => l.id).sort()).toEqual(["a", "b", "c"]);
  });

  it("always names a forced entity, even over another and when tiny", () => {
    const picked = pickLabels(
      [at("big", 100, 100, 9), at("focus", 102, 101, 1, true)],
      800,
      600,
    );
    expect(picked[0]?.id).toBe("focus");
    expect(picked.map((l) => l.id)).toEqual(["focus"]);
  });

  it("skips far-away dots and anything off screen", () => {
    const picked = pickLabels(
      [at("far", 100, 100, 2), at("off", -20, 100, 9), at("ok", 400, 300, 6)],
      800,
      600,
    );
    expect(picked.map((l) => l.id)).toEqual(["ok"]);
  });

  it("keeps names off a reserved area, except a forced one", () => {
    const reserved = [{ left: 100, right: 260, top: 90, bottom: 110 }];
    const picked = pickLabels(
      [at("under", 120, 100, 9), at("focus", 130, 102, 2, true)],
      800,
      600,
      reserved,
    );
    expect(picked.map((l) => l.id)).toEqual(["focus"]);
  });

  it("starts a name just right of its dot, however near the dot is", () => {
    expect(labelLeft({ x: 100, size: 6, width: 80 }, 800)).toBe(111);
    expect(labelLeft({ x: 100, size: 400, width: 80 }, 800)).toBe(145);
  });

  it("ends a name left of its dot where the screen would cut it off", () => {
    expect(labelLeft({ x: 300, size: 6, width: 80 }, 330)).toBe(209);
    // With less room on that side it stays.
    expect(labelLeft({ x: 100, size: 6, width: 300 }, 330)).toBe(111);
    // And it takes up the place it is drawn in.
    const picked = pickLabels(
      [at("edge", 300, 100, 9), at("under", 205, 100, 5)],
      330,
      600,
    );
    expect(picked.map((l) => l.id)).toEqual(["edge"]);
  });
});
