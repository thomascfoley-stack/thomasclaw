import { describe, expect, it } from "vitest";
import { emailDailyCap, linkedinDailyCap, ptDateOf, runAllowance } from "./caps";

describe("emailDailyCap", () => {
  it("follows the ramp 20, 30, 40, 50 by PT date", () => {
    expect(emailDailyCap("2026-11-04")).toBe(20);
    expect(emailDailyCap("2026-11-08")).toBe(20);
    expect(emailDailyCap("2026-11-09")).toBe(30);
    expect(emailDailyCap("2026-11-15")).toBe(30);
    expect(emailDailyCap("2026-11-16")).toBe(40);
    expect(emailDailyCap("2026-11-22")).toBe(40);
    expect(emailDailyCap("2026-11-23")).toBe(50);
    expect(emailDailyCap("2027-03-01")).toBe(50);
  });

  it("uses the Pacific date, not UTC", () => {
    // 2026-11-09 05:00 UTC is still Nov 8 in Los Angeles.
    const ptDate = ptDateOf(new Date("2026-11-09T05:00:00Z"));
    expect(ptDate).toBe("2026-11-08");
    expect(emailDailyCap(ptDate)).toBe(20);
  });
});

describe("runAllowance", () => {
  it("never exceeds the per-run limit or the day's remaining cap", () => {
    expect(runAllowance({ perRun: 10, cap: 20, countToday: 0 })).toBe(10);
    expect(runAllowance({ perRun: 10, cap: 20, countToday: 14 })).toBe(6);
    expect(runAllowance({ perRun: 10, cap: 20, countToday: 20 })).toBe(0);
    expect(runAllowance({ perRun: 10, cap: 20, countToday: 35 })).toBe(0);
    expect(runAllowance({ perRun: 5, cap: linkedinDailyCap(), countToday: 12 })).toBe(3);
  });

  it("applies a canary limit only downward", () => {
    expect(runAllowance({ perRun: 10, cap: 20, countToday: 0, limitOverride: 1 })).toBe(1);
    expect(runAllowance({ perRun: 10, cap: 20, countToday: 0, limitOverride: 50 })).toBe(10);
    expect(runAllowance({ perRun: 10, cap: 20, countToday: 19, limitOverride: 5 })).toBe(1);
    expect(runAllowance({ perRun: 10, cap: 20, countToday: 0, limitOverride: 0 })).toBe(0);
  });
});
