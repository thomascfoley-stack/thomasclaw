import { describe, expect, it } from "vitest";
import { labelLeft, pickLabels, type LabelCandidate } from "./space-labels";

const at = (
  id: string,
  x: number,
  y: number,
  size: number,
  forced = false,
): LabelCandidate => ({ id, x, y, size, width: 80, forced });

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
    expect(labelLeft({ x: 100, size: 6 })).toBe(111);
    expect(labelLeft({ x: 100, size: 400 })).toBe(145);
  });
});
