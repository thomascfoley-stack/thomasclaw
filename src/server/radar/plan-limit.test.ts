import { describe, expect, it } from "vitest";

import {
  apifyBlockedStreak,
  countPlanRefusedRuns,
  isPlanLimitScanError,
  planLimitScanDetail,
  planLimitScanError,
} from "./plan-limit";

const at = (iso: string) => new Date(iso);
const REFUSED = planLimitScanError(4);

describe("planLimitScanError", () => {
  it("names how many runs Apify refused", () => {
    expect(planLimitScanError(1)).toBe(
      "apify_plan_limit: Apify refused to start 1 run (monthly usage limit)",
    );
    expect(REFUSED).toBe(
      "apify_plan_limit: Apify refused to start 4 runs (monthly usage limit)",
    );
  });

  it("is recognized, with its readable detail", () => {
    expect(isPlanLimitScanError(REFUSED)).toBe(true);
    expect(isPlanLimitScanError("apify_plan_limit")).toBe(true);
    expect(isPlanLimitScanError("budget_exceeded")).toBe(false);
    expect(isPlanLimitScanError("apify_plan_limited")).toBe(false);
    expect(isPlanLimitScanError(null)).toBe(false);
    expect(planLimitScanDetail(REFUSED)).toBe(
      "Apify refused to start 4 runs (monthly usage limit)",
    );
    expect(planLimitScanDetail("apify_plan_limit")).toBe(
      "Apify refused to start the scan's runs",
    );
    expect(planLimitScanDetail("reaped")).toBeNull();
  });
});

describe("countPlanRefusedRuns", () => {
  it("counts only failed runs refused before Apify gave them a run id", () => {
    expect(
      countPlanRefusedRuns([
        { status: "failed", error: "apify_plan_limit", apifyRunId: null },
        { status: "failed", error: "apify_plan_limit", apifyRunId: "run_1" },
        { status: "processed", error: "apify_plan_limit", apifyRunId: null },
        { status: "failed", error: "start_failed: 403", apifyRunId: null },
        { status: "failed", error: "apify_plan_limit", apifyRunId: null },
      ]),
    ).toBe(2);
  });
});

describe("apifyBlockedStreak", () => {
  it("dates the streak from its oldest refused scan", () => {
    expect(
      apifyBlockedStreak([
        { startedAt: at("2026-10-26T14:00:00Z"), error: REFUSED },
        { startedAt: at("2026-10-24T14:00:00Z"), error: REFUSED },
        { startedAt: at("2026-10-22T14:00:00Z"), error: planLimitScanError(1) },
        { startedAt: at("2026-10-20T14:00:00Z"), error: null },
        { startedAt: at("2026-10-19T14:00:00Z"), error: REFUSED },
      ]),
    ).toEqual({ since: at("2026-10-22T14:00:00Z"), scans: 3 });
  });

  it("null when the latest scan was not refused", () => {
    expect(
      apifyBlockedStreak([
        { startedAt: at("2026-10-26T14:00:00Z"), error: null },
        { startedAt: at("2026-10-24T14:00:00Z"), error: REFUSED },
      ]),
    ).toBeNull();
    expect(
      apifyBlockedStreak([
        { startedAt: at("2026-10-26T14:00:00Z"), error: "budget_exceeded" },
      ]),
    ).toBeNull();
    expect(apifyBlockedStreak([])).toBeNull();
  });
});
