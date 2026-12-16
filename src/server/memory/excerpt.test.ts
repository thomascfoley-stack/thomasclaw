import { describe, expect, it } from "vitest";
import { excerpt } from "./excerpt";

const filler = (n: number, about = "the harbour") =>
  Array.from({ length: n }, (_, i) => `Line ${i} is about ${about}.`).join(" ");

describe("excerpt", () => {
  it("leaves a text that fits alone", () => {
    expect(excerpt("Likes tea.", "tea", 10)).toBe("Likes tea.");
  });

  it.each([
    ["start", `The chip is 620-098. ${filler(200)}`, /^The chip.*…$/],
    ["middle", `${filler(99)} The chip is 620-098. ${filler(99)}`, /^….*…$/],
    ["end", `${filler(200)} The chip is 620-098.`, /^….*620-098\.$/],
  ])("takes the part with the answer at the %s", (_where, text, shape) => {
    for (const max of [100, 400, 2_000]) {
      const part = excerpt(text, "What number does the chip have?", max);
      expect(part.length).toBeLessThanOrEqual(max);
      expect(part).toContain("The chip is 620-098.");
      expect(part).toMatch(shape);
    }
  });

  it("goes by the word that is said once, not the one that is everywhere", () => {
    const text = `${filler(150, "Biscuit")} He is allergic to nuts. ${filler(150, "Biscuit")}`;
    expect(excerpt(text, "Biscuit's allergies", 300)).toContain("allergic");
  });

  it("works without spaces between words", () => {
    const text = `${"今日は会議がありました。".repeat(80)}妹の誕生日は五月です。${"明日も会議があります。".repeat(80)}`;
    expect(excerpt(text, "妹の誕生日はいつ？", 200)).toContain("五月");
  });
});
