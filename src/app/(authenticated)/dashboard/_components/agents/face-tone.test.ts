import { describe, expect, it } from "vitest";
import { tone } from "./face-tone";

describe("tone", () => {
  it("mixes a colour towards white or black", () => {
    expect(tone("#808080", 0.5)).toBe("#c0c0c0");
    expect(tone("#808080", -0.5)).toBe("#404040");
    expect(tone("#F4782B", 0)).toBe("#f4782b");
  });

  it("stops at white and black", () => {
    expect(tone("#336699", 2)).toBe("#ffffff");
    expect(tone("#336699", -2)).toBe("#000000");
  });
});
