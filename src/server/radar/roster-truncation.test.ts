import { describe, expect, it } from "vitest";

import {
  detectRosterTruncation,
  isTruncatedRosterRun,
  maxTotal,
  rosterItemTotal,
  rosterTruncationBreakdown,
  rosterTruncationNotice,
  summarizeRosterTruncation,
  truncatedCompetitorIds,
} from "./roster-truncation";
import type { JsonValue } from "./types";

// Synthetic fixtures only. Shape of harvestapi~linkedin-company-employees
// items as seen in production 2026-10-13 (trimmed).
function employeeItem(n: number, totalElements: number | string): JsonValue {
  return {
    id: `ACoAAExampleId${String(n).padStart(4, "0")}`,
    firstName: "Jordan",
    lastName: `Example${n}`,
    _meta: {
      pagination: { pageNumber: 1, totalElements, totalPages: 15 },
    },
  };
}

describe("rosterItemTotal", () => {
  it("reads item._meta.pagination.totalElements", () => {
    expect(rosterItemTotal(employeeItem(1, 365))).toBe(365);
    expect(rosterItemTotal(employeeItem(1, "365"))).toBe(365);
  });

  it("is null when the actor reports no total", () => {
    expect(rosterItemTotal({ id: "x" })).toBeNull();
    expect(rosterItemTotal({ _meta: { pagination: {} } })).toBeNull();
    expect(
      rosterItemTotal({ _meta: { pagination: { totalElements: -1 } } }),
    ).toBeNull();
    expect(rosterItemTotal(null)).toBeNull();
    expect(rosterItemTotal([1, 2])).toBeNull();
  });

  it("maxTotal keeps the largest reported total", () => {
    expect(maxTotal(null, null)).toBeNull();
    expect(maxTotal(null, 12)).toBe(12);
    expect(maxTotal(365, 12)).toBe(365);
  });
});

describe("detectRosterTruncation", () => {
  it("production case: 25 of 365 asked 600 is truncated (free-plan cap)", () => {
    expect(
      detectRosterTruncation({
        itemsReturned: 25,
        maxItems: 600,
        totalAvailable: 365,
        limitText: false,
      }),
    ).toBe("apify_plan_limit");
  });

  it("detected from totalElements alone when the count is not the cap", () => {
    expect(
      detectRosterTruncation({
        itemsReturned: 40,
        maxItems: 600,
        totalAvailable: 365,
        limitText: false,
      }),
    ).toBe("roster_truncated");
  });

  it("detected from the free-plan cap when no total is reported", () => {
    expect(
      detectRosterTruncation({
        itemsReturned: 25,
        maxItems: 150,
        totalAvailable: null,
        limitText: false,
      }),
    ).toBe("apify_plan_limit");
  });

  it("detected from the limit text (statusMessage, error row or run log)", () => {
    expect(
      detectRosterTruncation({
        itemsReturned: 0,
        maxItems: 200,
        totalAvailable: null,
        limitText: true,
      }),
    ).toBe("apify_plan_limit");
  });

  it("a run that returned everything it asked for is never truncated", () => {
    expect(
      detectRosterTruncation({
        itemsReturned: 150,
        maxItems: 150,
        totalAvailable: 900,
        limitText: true,
      }),
    ).toBeNull();
  });

  it("a short run with no evidence of more people is complete", () => {
    expect(
      detectRosterTruncation({
        itemsReturned: 12,
        maxItems: 200,
        totalAvailable: 12,
        limitText: false,
      }),
    ).toBeNull();
    expect(
      detectRosterTruncation({
        itemsReturned: 0,
        maxItems: 200,
        totalAvailable: null,
        limitText: false,
      }),
    ).toBeNull();
  });
});

describe("detectRosterTruncation: the actor's total proves a complete run", () => {
  it("25 of total 25 is complete, even at the free-plan cap (paid plan)", () => {
    expect(
      detectRosterTruncation({
        itemsReturned: 25,
        maxItems: 150,
        totalAvailable: 25,
        limitText: false,
      }),
    ).toBeNull();
  });

  it("10 of total 10 is complete, even with the free-plan limit text", () => {
    expect(
      detectRosterTruncation({
        itemsReturned: 10,
        maxItems: 200,
        totalAvailable: 10,
        limitText: true,
      }),
    ).toBeNull();
  });

  it("the cap without a reported total is still truncated", () => {
    expect(
      detectRosterTruncation({
        itemsReturned: 25,
        maxItems: 150,
        totalAvailable: null,
        limitText: false,
      }),
    ).toBe("apify_plan_limit");
  });
});

describe("isTruncatedRosterRun", () => {
  it("is a processed roster run with a truncation code", () => {
    expect(
      isTruncatedRosterRun({
        purpose: "roster_sales",
        status: "processed",
        error: "apify_plan_limit",
      }),
    ).toBe(true);
    expect(
      isTruncatedRosterRun({
        purpose: "roster_sales",
        status: "processed",
        error: "roster_truncated",
      }),
    ).toBe(true);
    // A failed run is handled as failed, not as truncated.
    expect(
      isTruncatedRosterRun({
        purpose: "roster_sales",
        status: "failed",
        error: "apify_plan_limit",
      }),
    ).toBe(false);
    expect(
      isTruncatedRosterRun({
        purpose: "roster_sales",
        status: "processed",
        error: null,
      }),
    ).toBe(false);
    expect(
      isTruncatedRosterRun({
        purpose: "enrich_authors",
        status: "processed",
        error: "apify_plan_limit",
      }),
    ).toBe(false);
  });
});

describe("roster truncation notice", () => {
  const sales = {
    purpose: "roster_sales",
    status: "processed",
    error: "apify_plan_limit",
    itemCount: 25,
    maxItems: 600,
    totalAvailable: 365,
  };

  it("one capped search: the exact notice", () => {
    const s = summarizeRosterTruncation([sales]);
    if (!s) throw new Error("expected a summary");
    expect(rosterTruncationNotice(s)).toBe(
      "Roster incomplete: Apify returned 25 of 365 people (free plan caps this search at 25 per run). Upgrade Apify to load the full roster.",
    );
    expect(rosterTruncationBreakdown(s)).toBe("Sales & BD 25 of 365");
  });

  it("several searches add up; an unknown total reads as 'up to' maxItems", () => {
    const s = summarizeRosterTruncation([
      sales,
      {
        purpose: "roster_leaders",
        status: "processed",
        error: "apify_plan_limit",
        itemCount: 25,
        maxItems: 150,
        totalAvailable: null,
      },
      {
        purpose: "roster_solutions",
        status: "processed",
        error: null,
        itemCount: 0,
        maxItems: 200,
        totalAvailable: null,
      },
    ]);
    if (!s) throw new Error("expected a summary");
    expect(rosterTruncationNotice(s)).toBe(
      "Roster incomplete: Apify returned 50 of up to 515 people (free plan caps these searches at 25 per run). Upgrade Apify to load the full roster.",
    );
    expect(rosterTruncationBreakdown(s)).toBe(
      "Sales & BD 25 of 365 · Leaders 25 of up to 150",
    );
  });

  it("a total above maxItems counts what the run would load", () => {
    const s = summarizeRosterTruncation([{ ...sales, totalAvailable: 2400 }]);
    expect(s?.available).toBe(600);
  });

  it("not caused by the plan: no upgrade advice", () => {
    const s = summarizeRosterTruncation([
      { ...sales, error: "roster_truncated", itemCount: 40 },
    ]);
    if (!s) throw new Error("expected a summary");
    expect(rosterTruncationNotice(s)).toBe(
      "Roster incomplete: Apify returned 40 of 365 people (the search stopped before loading everyone).",
    );
  });

  it("mixed causes: the free-plan sentence names only the capped searches", () => {
    const s = summarizeRosterTruncation([
      sales,
      {
        purpose: "roster_leaders",
        status: "processed",
        error: "roster_truncated",
        itemCount: 40,
        maxItems: 150,
        totalAvailable: 90,
      },
    ]);
    if (!s) throw new Error("expected a summary");
    expect(rosterTruncationNotice(s)).toBe(
      "Roster incomplete: Apify returned 65 of 455 people (free plan caps 1 of these 2 searches at 25 per run). Upgrade Apify to load the full roster.",
    );
    expect(rosterTruncationBreakdown(s)).toBe(
      "Sales & BD 25 of 365 · Leaders 40 of 90",
    );
  });

  it("no notice when no roster run was truncated", () => {
    expect(
      summarizeRosterTruncation([
        { ...sales, error: null, itemCount: 365 },
        { ...sales, status: "failed", error: "apify FAILED", itemCount: 0 },
      ]),
    ).toBeNull();
    expect(summarizeRosterTruncation([])).toBeNull();
  });
});

describe("truncatedCompetitorIds", () => {
  const competitors = [
    {
      id: "cmp_alpha",
      linkedinUrl: "https://www.linkedin.com/company/alphavec-io",
      linkedinUniversalName: "alphavec-io",
    },
    {
      id: "cmp_beta",
      linkedinUrl: "https://www.linkedin.com/company/betagraph",
      linkedinUniversalName: "betagraph",
    },
  ];

  it("maps a run's companies to competitors (by URL or company slug)", () => {
    expect(
      truncatedCompetitorIds(
        [{ companies: ["https://linkedin.com/company/AlphaVec-io/"] }],
        competitors,
      ),
    ).toEqual(["cmp_alpha"]);
  });

  it("is 'all' when a run's companies are unknown or unmatched", () => {
    expect(truncatedCompetitorIds([{}], competitors)).toBe("all");
    expect(truncatedCompetitorIds([null], competitors)).toBe("all");
    expect(
      truncatedCompetitorIds(
        [{ companies: ["https://www.linkedin.com/company/unknown-co"] }],
        competitors,
      ),
    ).toBe("all");
  });

  it("is empty without truncated runs", () => {
    expect(truncatedCompetitorIds([], competitors)).toEqual([]);
  });
});
