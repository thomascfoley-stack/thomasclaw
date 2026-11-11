import { describe, expect, it } from "vitest";
import { diffLines, foldUnchanged } from "./diff";

describe("diffLines", () => {
  it("marks added, removed and unchanged lines", () => {
    expect(diffLines("a\nb\nc", "a\nB\nc\nd")).toEqual([
      { kind: "same", text: "a" },
      { kind: "remove", text: "b" },
      { kind: "add", text: "B" },
      { kind: "same", text: "c" },
      { kind: "add", text: "d" },
    ]);
  });

  it("handles empty sides", () => {
    expect(diffLines("", "x")).toEqual([{ kind: "add", text: "x" }]);
    expect(diffLines("x", "")).toEqual([{ kind: "remove", text: "x" }]);
    expect(diffLines("", "")).toEqual([]);
  });
});

describe("foldUnchanged", () => {
  it("folds long unchanged runs into gaps, keeping context around changes", () => {
    const before = ["1", "2", "3", "4", "5", "6", "7"].join("\n");
    const after = ["1", "2", "3", "4", "5", "6", "7", "8"].join("\n");
    expect(foldUnchanged(diffLines(before, after))).toEqual([
      { kind: "gap", count: 6 },
      { kind: "same", text: "7" },
      { kind: "add", text: "8" },
    ]);
  });

  it("leaves a diff with no changes as one gap", () => {
    expect(foldUnchanged(diffLines("a\nb", "a\nb"))).toEqual([{ kind: "gap", count: 2 }]);
  });
});
