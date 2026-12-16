import { describe, expect, it } from "vitest";
import { memoryFill } from "./memory-fill";

const limits = { limitItems: 5_000, limitBytes: 10_000_000 };

describe("memoryFill", () => {
  it("says nothing while there is room", () => {
    expect(memoryFill({ items: 43, bytes: 7_900_000, ...limits })).toEqual({
      share: 0.79,
      warning: null,
    });
  });

  it("warns from 80 percent, whichever of the two runs out first", () => {
    for (const used of [
      { items: 43, bytes: 8_000_000 },
      { items: 4_000, bytes: 12 },
    ]) {
      const { share, warning } = memoryFill({ ...used, ...limits });
      expect(share).toBe(0.8);
      expect(warning).toContain("Memory is almost full.");
    }
  });

  it("says when it is full", () => {
    const { warning } = memoryFill({ items: 5_000, bytes: 12, ...limits });
    expect(warning).toContain("Memory is full.");
  });
});
