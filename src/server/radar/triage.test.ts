import { describe, expect, it } from "vitest";
import {
  compareQueueRows,
  icpQualified,
  reasonChips,
  triageBand,
  type TriageInput,
  type TriageLead,
  type TriageSignal,
} from "./triage";

// Triage bands and reason chips (docs/radar-redesign-plan.md 4.2, 4.3) over
// synthetic accounts. Tiers are inputs here; the band never changes them.

const SCAN = "scan_latest";
const T0 = new Date("2026-10-20T14:00:00.000Z");
const DAY = 86_400_000;

function signal(o: Partial<TriageSignal> = {}): TriageSignal {
  return {
    actedAt: new Date(T0.getTime() - DAY),
    firstSeenScanId: SCAN,
    kind: "reaction",
    qualityStrength: 2,
    qualityReason: "Technical buyer on a retrieval post",
    competitorName: "Example Vector",
    repName: "Jordan Example",
    authorName: "Priya Example",
    authorTitle: "VP Engineering",
    authorIsIcpBuyer: false,
    ...o,
  };
}

function lead(o: Partial<TriageLead> = {}): TriageLead {
  return {
    status: "none_found",
    competitorName: "Example Vector",
    ceoActedAt: new Date(T0.getTime() - 3 * DAY),
    expiresAt: new Date(T0.getTime() + 27 * DAY),
    repsChecked: 5,
    tierReason: null,
    ...o,
  };
}

function input(o: {
  tier?: TriageInput["company"]["tier"];
  icpFit?: number | null;
  hasIcpBuyer?: boolean;
  competitors?: string[];
  people?: number;
  previousTier?: TriageInput["company"]["previousTier"];
  tierChangedAt?: Date | null;
  lead?: TriageLead | null;
  signals?: TriageSignal[];
  windowStart?: Date | null;
  topCompetitorCategory?: string | null;
}): TriageInput {
  return {
    company: {
      id: "company_1",
      name: "Acme Example",
      tier: o.tier ?? "warm",
      tierReason: null,
      previousTier: o.previousTier ?? null,
      tierChangedAt: o.tierChangedAt ?? null,
      icpFit: o.icpFit ?? null,
      hasIcpBuyer: o.hasIcpBuyer ?? false,
      competitors30d: o.competitors ?? ["Example Vector"],
      people30d: o.people ?? 1,
      lastSignalAt: new Date(T0.getTime() - DAY),
      topCompetitorCategory: o.topCompetitorCategory ?? null,
    },
    lead: o.lead ?? null,
    signals: o.signals ?? [signal()],
    latestScanId: SCAN,
    windowStart: o.windowStart ?? new Date(T0.getTime() - 7 * DAY),
  };
}

describe("icpQualified", () => {
  it("is fit >= 60, else an ICP buyer engaged", () => {
    expect(icpQualified({ icpFit: 60, hasIcpBuyer: false })).toBe(true);
    expect(icpQualified({ icpFit: 59, hasIcpBuyer: true })).toBe(false);
    expect(icpQualified({ icpFit: null, hasIcpBuyer: true })).toBe(true);
    expect(icpQualified({ icpFit: null, hasIcpBuyer: false })).toBe(false);
  });
});

describe("triageBand", () => {
  it("act: Super by any path, a confirmed lead, or Hot with fit or a strong signal", () => {
    expect(triageBand(input({ tier: "super" }))).toBe("act");
    expect(
      triageBand(
        input({ tier: "warm", lead: lead({ status: "corroborated" }) }),
      ),
    ).toBe("act");
    expect(triageBand(input({ tier: "hot", icpFit: 70 }))).toBe("act");
    expect(
      triageBand(
        input({ tier: "hot", signals: [signal({ qualityStrength: 3 })] }),
      ),
    ).toBe("act");
  });

  it("look: plain Hot, or Warm with fit, a comment, a strong signal or an open lead", () => {
    expect(triageBand(input({ tier: "hot" }))).toBe("look");
    expect(triageBand(input({ tier: "warm", hasIcpBuyer: true }))).toBe("look");
    expect(
      triageBand(
        input({ tier: "warm", signals: [signal({ kind: "comment" })] }),
      ),
    ).toBe("look");
    expect(
      triageBand(
        input({ tier: "warm", signals: [signal({ qualityStrength: 3 })] }),
      ),
    ).toBe("look");
    expect(triageBand(input({ tier: "warm", lead: lead() }))).toBe("look");
    expect(
      triageBand(input({ tier: null, lead: lead({ status: "queued" }) })),
    ).toBe("look");
  });

  it("watch: a plain Warm like, Cooled, or an expired lead", () => {
    expect(triageBand(input({ tier: "warm" }))).toBe("watch");
    expect(triageBand(input({ tier: "cooled", signals: [] }))).toBe("watch");
    expect(
      triageBand(input({ tier: "warm", lead: lead({ status: "expired" }) })),
    ).toBe("watch");
  });
});

describe("reasonChips", () => {
  it("leads with the CEO lead, then competitors, in the documented order", () => {
    const chips = reasonChips(
      input({
        tier: "super",
        lead: lead({
          status: "corroborated",
          tierReason: "Example Vector CEO + AE Jane D. engaged here",
        }),
        competitors: ["Example Vector", "Example Graph"],
        icpFit: 88,
        previousTier: "warm",
        tierChangedAt: new Date(T0.getTime() - 2 * DAY),
        signals: [
          signal({
            kind: "comment",
            qualityStrength: 3,
            authorIsIcpBuyer: true,
          }),
          signal({ firstSeenScanId: "scan_older" }),
        ],
      }),
    );
    expect(chips.map((c) => c.key)).toEqual([
      "ceo_confirmed",
      "multi_competitor",
      "escalated",
      "icp_buyer",
      "icp_fit",
      "comment",
      "strong",
      "new",
    ]);
    expect(chips[0]?.text).toBe("Example Vector CEO + AE Jane D. engaged here");
    expect(chips[1]?.text).toBe("2 competitors: Example Vector, Example Graph");
    expect(chips[2]?.text).toBe("Warm → Super Oct 18");
    expect(chips[3]?.text).toBe("ICP buyer: Priya Example, VP Engineering");
    expect(chips[5]?.text).toBe("Jordan Example (Example Vector) commented");
    expect(chips[6]?.text).toBe("Strong: Technical buyer on a retrieval post");
    expect(chips[7]?.text).toBe("1 new this scan");
  });

  it("names the most active competitor's category after the signal chips", () => {
    const chips = reasonChips(
      input({
        tier: "hot",
        competitors: ["Example Graph", "Example Vector"],
        topCompetitorCategory: "Graph Database",
        signals: [signal({ kind: "comment" })],
      }),
    );
    expect(chips.map((c) => c.key)).toEqual([
      "multi_competitor",
      "comment",
      "category",
      "new",
    ]);
    expect(chips[2]?.text).toBe("Graph Database: Example Graph");
    expect(
      reasonChips(input({ topCompetitorCategory: null })).some(
        (c) => c.key === "category",
      ),
    ).toBe(false);
  });

  it("describes a watched or checking lead with its dates", () => {
    expect(reasonChips(input({ lead: lead() }))[0]).toEqual({
      key: "ceo_watch",
      text: "Example Vector CEO engaged Oct 17 · no rep yet, lead expires Nov 16",
    });
    expect(
      reasonChips(
        input({ lead: lead({ status: "digging", repsChecked: 0 }) }),
      )[0],
    ).toEqual({
      key: "ceo_checking",
      text: "Example Vector CEO engaged Oct 17 · checking their reps",
    });
  });

  it("falls back to reach when nothing else explains the row, and never to escalations outside the window or downward", () => {
    const chips = reasonChips(
      input({
        tier: "hot",
        people: 3,
        previousTier: "super",
        tierChangedAt: new Date(T0.getTime() - DAY),
        signals: [
          signal({ firstSeenScanId: "scan_older", qualityStrength: 1 }),
        ],
      }),
    );
    expect(chips).toEqual([
      { key: "reach", text: "Example Vector reached 3 people" },
    ]);
    const old = reasonChips(
      input({
        tier: "hot",
        previousTier: "warm",
        tierChangedAt: new Date(T0.getTime() - 20 * DAY),
        signals: [],
      }),
    );
    expect(old.map((c) => c.key)).not.toContain("escalated");
  });
});

describe("compareQueueRows", () => {
  const base = {
    band: "look" as const,
    snoozed: false,
    newInWindow: 1,
    people30d: 1,
    icpQualified: false,
    lastSignalAt: T0,
    name: "B",
  };
  it("orders by band, then new, then people, then fit, then recency, then name", () => {
    expect(compareQueueRows({ ...base, band: "act" }, base)).toBeLessThan(0);
    expect(compareQueueRows({ ...base, snoozed: true }, base)).toBeGreaterThan(
      0,
    );
    expect(compareQueueRows({ ...base, newInWindow: 3 }, base)).toBeLessThan(0);
    expect(compareQueueRows({ ...base, people30d: 4 }, base)).toBeLessThan(0);
    expect(
      compareQueueRows({ ...base, icpQualified: true }, base),
    ).toBeLessThan(0);
    expect(
      compareQueueRows(
        { ...base, lastSignalAt: new Date(T0.getTime() - DAY) },
        base,
      ),
    ).toBeGreaterThan(0);
    expect(compareQueueRows({ ...base, name: "A" }, base)).toBeLessThan(0);
  });
});
