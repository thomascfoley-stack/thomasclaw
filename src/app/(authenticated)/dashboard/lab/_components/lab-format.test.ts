import { describe, expect, it } from "vitest";
import {
  average,
  differenceLabel,
  formatCount,
  formatMs,
  outcomeOf,
  percent,
  plural,
} from "./lab-format";

describe("lab formatting", () => {
  it("names the outcome from the passages each side alone returned", () => {
    expect(outcomeOf({ onlyGraph: 2, onlyVector: 0 })).toBe("graph_more");
    expect(outcomeOf({ onlyGraph: 0, onlyVector: 3 })).toBe("vector_more");
    expect(outcomeOf({ onlyGraph: 1, onlyVector: 1 })).toBe("different");
    expect(outcomeOf({ onlyGraph: 0, onlyVector: 0 })).toBe("same");
  });

  it("formats time, counts, shares and averages", () => {
    expect(formatMs(240)).toBe("240 ms");
    expect(formatMs(1431)).toBe("1.4 s");
    expect(formatCount(12345)).toBe("12,345");
    expect(percent(1, 3)).toBe(33);
    expect(percent(0, 0)).toBe(0);
    expect(average(21, 5)).toBe("4.2");
    expect(average(20, 5)).toBe("4");
    expect(average(0, 0)).toBe("0");
    expect(plural(1, "path")).toBe("1 path");
    expect(plural(1200, "path")).toBe("1,200 paths");
    expect(differenceLabel({ onlyGraph: 0, onlyVector: 0 })).toBe(
      "Same passages",
    );
    expect(differenceLabel({ onlyGraph: 2, onlyVector: 1 })).toBe(
      "+2 graph, +1 vector",
    );
  });
});
