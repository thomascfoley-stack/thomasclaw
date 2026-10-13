import { describe, expect, it } from "vitest";
import {
  alertedTierAfterRecompute,
  computeCompanyTier,
  escalationTarget,
  inTierWindow,
  tierRank,
  tierWindowStart,
  type TierCeoLead,
  type TierSignal,
} from "./tiers";
import type { Tier } from "./types";

const AS_OF = new Date("2026-10-13T14:30:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (d: number) => new Date(AS_OF.getTime() - d * DAY);

function lead(over: Partial<TierCeoLead> = {}): TierCeoLead {
  return {
    competitorName: "Alpha Vector",
    ceoActedAt: daysAgo(2),
    reason: "Alpha Vector CEO + AE Jordan E. engaged here",
    ...over,
  };
}

const COMPETITORS = {
  a: { competitorId: "comp_a", competitorName: "Alpha Vector" },
  b: { competitorId: "comp_b", competitorName: "Beta Graph" },
} as const;

function sig(
  over: Partial<TierSignal> & { c?: keyof typeof COMPETITORS } = {},
): TierSignal {
  const { c = "a", ...rest } = over;
  return {
    companyId: "company_example_ai",
    ...COMPETITORS[c],
    authorPersonId: "person_1",
    authorIsIcpBuyer: false,
    actedAt: daysAgo(1),
    ...rest,
  };
}

describe("window", () => {
  it("is (asOf - 30d, asOf]", () => {
    expect(tierWindowStart(AS_OF)).toEqual(daysAgo(30));
    expect(inTierWindow(daysAgo(30), AS_OF)).toBe(false);
    expect(inTierWindow(new Date(daysAgo(30).getTime() + 1), AS_OF)).toBe(true);
    expect(inTierWindow(AS_OF, AS_OF)).toBe(true);
    expect(inTierWindow(new Date(AS_OF.getTime() + 1), AS_OF)).toBe(false);
  });
});

describe("computeCompanyTier", () => {
  it("cooled with no signals in 30 days", () => {
    expect(computeCompanyTier([sig({ actedAt: daysAgo(45) })], AS_OF)).toEqual({
      tier: "cooled",
      tierReason: "No competitor activity in 30 days",
      signals30d: 0,
      people30d: 0,
      competitors30d: [],
      icpBuyers30d: 0,
    });
    expect(computeCompanyTier([], AS_OF).tier).toBe("cooled");
  });

  it("warm: one competitor, one person", () => {
    const r = computeCompanyTier([sig()], AS_OF);
    expect(r.tier).toBe("warm");
    expect(r.tierReason).toBe("Alpha Vector reached 1 person");
  });

  it("warm: one competitor, two signals on one person", () => {
    const r = computeCompanyTier([sig(), sig({ actedAt: daysAgo(2) })], AS_OF);
    expect(r.tier).toBe("warm");
    expect(r.signals30d).toBe(2);
    expect(r.people30d).toBe(1);
  });

  it("hot: two people reached by one competitor", () => {
    const r = computeCompanyTier(
      [sig(), sig({ authorPersonId: "person_2", authorIsIcpBuyer: true })],
      AS_OF,
    );
    expect(r).toEqual({
      tier: "hot",
      tierReason: "Alpha Vector reached 2 people",
      signals30d: 2,
      people30d: 2,
      competitors30d: ["Alpha Vector"],
      icpBuyers30d: 1,
    });
  });

  it("super: two competitors", () => {
    const r = computeCompanyTier(
      [sig(), sig({ c: "b" }), sig({ c: "b" })],
      AS_OF,
    );
    expect(r.tier).toBe("super");
    expect(r.tierReason).toBe("2 competitors");
    // ordered by signal count desc
    expect(r.competitors30d).toEqual(["Beta Graph", "Alpha Vector"]);
  });

  it("a CEO engagement alone is tiered like any signal (no CEO rule)", () => {
    // The CEO's like is one signal on one person: Warm, not Super.
    const r = computeCompanyTier([sig()], AS_OF);
    expect(r.tier).toBe("warm");
  });

  it("super: a corroborated CEO lead (CEO + another rep of that competitor)", () => {
    const r = computeCompanyTier([sig()], AS_OF, [lead()]);
    expect(r.tier).toBe("super");
    expect(r.tierReason).toBe("Alpha Vector CEO + AE Jordan E. engaged here");
  });

  it("a corroborated lead whose CEO engagement left the window does not count", () => {
    const r = computeCompanyTier([sig()], AS_OF, [
      lead({ ceoActedAt: daysAgo(30) }),
    ]);
    expect(r.tier).toBe("warm");
  });

  it("a corroborated lead makes Super even when its signals are excluded (non-technical authors)", () => {
    const r = computeCompanyTier([], AS_OF, [lead()]);
    expect(r.tier).toBe("super");
    expect(r.signals30d).toBe(0);
    expect(r.competitors30d).toEqual(["Alpha Vector"]);
  });

  it("both reasons when two competitors and a corroborated lead", () => {
    const r = computeCompanyTier([sig({ c: "b" }), sig()], AS_OF, [
      lead({
        competitorName: "Beta Graph",
        reason: "Beta Graph CEO + AE Sam R. engaged here",
      }),
    ]);
    expect(r.tierReason).toBe(
      "2 competitors · Beta Graph CEO + AE Sam R. engaged here",
    );
  });

  it("company-page posts count as signals and competitors but not people", () => {
    const pageOnly = computeCompanyTier(
      [
        sig({ authorPersonId: null }),
        sig({ authorPersonId: null, actedAt: daysAgo(3) }),
      ],
      AS_OF,
    );
    expect(pageOnly.tier).toBe("warm");
    expect(pageOnly.people30d).toBe(0);
    expect(pageOnly.signals30d).toBe(2);
    expect(pageOnly.tierReason).toBe(
      "Alpha Vector engaged with the company page",
    );

    const twoCompetitorsOnPage = computeCompanyTier(
      [sig({ authorPersonId: null }), sig({ c: "b", authorPersonId: null })],
      AS_OF,
    );
    expect(twoCompetitorsOnPage.tier).toBe("super");

    const onePersonPlusPage = computeCompanyTier(
      [sig(), sig({ authorPersonId: null })],
      AS_OF,
    );
    expect(onePersonPlusPage.tier).toBe("warm");
  });

  it("30-day edge on actedAt: exactly 30 d out, 30 d - 1 ms in", () => {
    const exactly = computeCompanyTier(
      [sig(), sig({ authorPersonId: "person_2", actedAt: daysAgo(30) })],
      AS_OF,
    );
    expect(exactly.tier).toBe("warm");
    expect(exactly.signals30d).toBe(1);

    const justIn = computeCompanyTier(
      [
        sig(),
        sig({
          authorPersonId: "person_2",
          actedAt: new Date(daysAgo(30).getTime() + 1),
        }),
      ],
      AS_OF,
    );
    expect(justIn.tier).toBe("hot");
  });

  it("people reached are counted per competitor for Hot", () => {
    // Two people, but each via a different competitor -> super by competitors,
    // and a single competitor with one person each would not be hot.
    const r = computeCompanyTier(
      [sig(), sig({ c: "b", authorPersonId: "person_2" })],
      AS_OF,
    );
    expect(r.tier).toBe("super");
    expect(r.people30d).toBe(2);
  });

  it("excluded and pending signals are ignored", () => {
    const r = computeCompanyTier(
      [
        sig(),
        sig({ c: "b", status: "excluded" }),
        sig({ authorPersonId: "person_2", status: "pending_enrichment" }),
        sig({ c: "b", authorPersonId: "person_3", status: "excluded" }),
      ],
      AS_OF,
    );
    expect(r.tier).toBe("warm");
    expect(r.signals30d).toBe(1);
    expect(r.competitors30d).toEqual(["Alpha Vector"]);
    const onlyExcluded = computeCompanyTier(
      [sig({ status: "excluded" })],
      AS_OF,
    );
    expect(onlyExcluded.tier).toBe("cooled");
    expect(computeCompanyTier([sig({ status: "ready" })], AS_OF).tier).toBe(
      "warm",
    );
  });

  it("best competitor tie-break: more people, then more signals, then name", () => {
    const r = computeCompanyTier(
      [
        sig({ c: "b", authorPersonId: "p1" }),
        sig({ c: "a", authorPersonId: "p1" }),
        sig({ c: "a", authorPersonId: "p2" }),
      ],
      AS_OF,
    );
    expect(r.competitors30d).toEqual(["Alpha Vector", "Beta Graph"]);
  });
});

describe("tierRank / escalationTarget", () => {
  it("ranks", () => {
    expect(tierRank(null)).toBe(-1);
    expect(tierRank("cooled")).toBe(0);
    expect(tierRank("warm")).toBe(1);
    expect(tierRank("hot")).toBe(2);
    expect(tierRank("super")).toBe(3);
  });

  const matrix: Array<[Tier | null, Tier | null, "hot" | "super" | null]> = [
    ["hot", null, "hot"],
    ["super", null, "super"],
    ["super", "hot", "super"],
    ["hot", "hot", null],
    ["hot", "super", null],
    ["super", "super", null],
    ["warm", null, null],
    ["cooled", null, null],
    [null, null, null],
    ["hot", "warm", "hot"],
  ];
  it.each(matrix)("tier %s, alerted %s -> %s", (tier, alerted, expected) => {
    expect(escalationTarget(tier, alerted)).toBe(expected);
  });
});

describe("alertedTierAfterRecompute", () => {
  it("cooled resets", () => {
    expect(
      alertedTierAfterRecompute({
        tier: "cooled",
        alertedTier: "super",
        alertedAt: daysAgo(1),
        asOf: AS_OF,
      }),
    ).toBeNull();
  });

  it("a drop within the alert window keeps the alert (Hot -> Warm -> Hot: no re-alert)", () => {
    const alerted = alertedTierAfterRecompute({
      tier: "warm",
      alertedTier: "hot",
      alertedAt: daysAgo(10),
      asOf: AS_OF,
    });
    expect(alerted).toBe("hot");
    expect(escalationTarget("hot", alerted)).toBeNull();
  });

  it("a drop that outlived the window resets", () => {
    expect(
      alertedTierAfterRecompute({
        tier: "warm",
        alertedTier: "hot",
        alertedAt: daysAgo(31),
        asOf: AS_OF,
      }),
    ).toBeNull();
    // exactly 30 days is not past the window
    expect(
      alertedTierAfterRecompute({
        tier: "warm",
        alertedTier: "hot",
        alertedAt: daysAgo(30),
        asOf: AS_OF,
      }),
    ).toBe("hot");
  });

  it("Super -> Hot keeps super (no alert)", () => {
    const alerted = alertedTierAfterRecompute({
      tier: "hot",
      alertedTier: "super",
      alertedAt: daysAgo(5),
      asOf: AS_OF,
    });
    expect(alerted).toBe("super");
    expect(escalationTarget("hot", alerted)).toBeNull();
  });

  it("no drop keeps the value; never-alerted stays null", () => {
    expect(
      alertedTierAfterRecompute({
        tier: "super",
        alertedTier: "hot",
        alertedAt: daysAgo(40),
        asOf: AS_OF,
      }),
    ).toBe("hot");
    expect(
      alertedTierAfterRecompute({
        tier: "hot",
        alertedTier: null,
        alertedAt: null,
        asOf: AS_OF,
      }),
    ).toBeNull();
  });

  it("after Cooled, a return to Hot alerts again", () => {
    const reset = alertedTierAfterRecompute({
      tier: "cooled",
      alertedTier: "hot",
      alertedAt: daysAgo(40),
      asOf: AS_OF,
    });
    expect(escalationTarget("hot", reset)).toBe("hot");
  });
});
