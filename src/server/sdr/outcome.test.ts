import { describe, expect, it } from "vitest";
import { deriveRunStatus, nextFailureStreak } from "./outcome";

describe("deriveRunStatus", () => {
  it("is succeeded only with no error and no block", () => {
    expect(deriveRunStatus({ blockedReason: null, errors: [] })).toBe("succeeded");
    expect(deriveRunStatus({ blockedReason: null, errors: ["x"] })).toBe("failed");
    expect(deriveRunStatus({ blockedReason: "monaco_unreachable", errors: [] })).toBe("blocked");
    expect(deriveRunStatus({ blockedReason: "token_budget", errors: ["x"] })).toBe("blocked");
  });
});

describe("nextFailureStreak", () => {
  it("counts failures, resets on success and leaves blocked runs alone", () => {
    expect(nextFailureStreak(0, "failed")).toBe(1);
    expect(nextFailureStreak(2, "failed")).toBe(3);
    expect(nextFailureStreak(2, "blocked")).toBe(2);
    expect(nextFailureStreak(2, "succeeded")).toBe(0);
  });
});
