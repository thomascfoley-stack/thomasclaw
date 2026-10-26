import { describe, expect, it } from "vitest";
import {
  effectiveMonitorState,
  planActivityRuns,
  planDigRuns,
  planEnrichmentRuns,
  planRecheckRuns,
  planRosterRuns,
  rosterPlanCostUsd,
  type PlannableRep,
} from "./plan";
import type { TrackedRole } from "./types";

const DONE = {
  monitoredSince: new Date("2026-10-01T00:00:00Z"),
  lastSuccessAt: null,
};

function rep(
  n: number,
  o: {
    role?: TrackedRole | null;
    pinned?: boolean;
    baseline?: boolean;
    lastSignalAt?: Date;
  } = {},
): PlannableRep {
  return {
    id: `rep${String(n).padStart(3, "0")}`,
    linkedinUrl: `https://www.linkedin.com/in/ACwAAExampleRepUrn${String(n).padStart(4, "0")}`,
    role: o.role === undefined ? "ae" : o.role,
    pinned: o.pinned ?? false,
    lastSignalAt: o.lastSignalAt ?? null,
    monitors: o.baseline ? {} : { reaction: DONE, comment: DONE },
  };
}

describe("planActivityRuns", () => {
  it("builds the exact actor inputs and limits", () => {
    const plan = planActivityRuns([rep(1), rep(2)], {
      budgetUsd: 8,
      perProfile: 10,
      batchSize: 50,
    });
    expect(plan.runs).toHaveLength(2);
    const [reactions, comments] = plan.runs;
    expect(reactions).toMatchObject({
      purpose: "reactions",
      batchNo: 1,
      actorName: "harvestapi~linkedin-profile-reactions",
      isBaseline: false,
      maxItems: 20,
      // 20 x $0.002 x 1.1 headroom = $0.044, rounded UP (never below cost)
      maxChargeUsd: 0.05,
    });
    expect(reactions?.input).toEqual({
      profiles: [rep(1).linkedinUrl, rep(2).linkedinUrl],
      maxItems: 10,
      postedLimit: "month",
    });
    expect(comments?.actorName).toBe("harvestapi~linkedin-profile-comments");
    expect(Object.keys(comments?.input ?? {}).sort()).toEqual([
      "maxItems",
      "postedLimit",
      "profiles",
    ]);
    expect(plan).toMatchObject({
      repsPlanned: 2,
      repsSkipped: 0,
      estimatedUsd: 0.08,
    });
  });

  it("scales per-profile items down to fit the scan budget", () => {
    const reps = Array.from({ length: 100 }, (_, i) => rep(i + 1));
    // 100 × 2 × 10 × 0.002 = $4 > $2 → per = floor(10 × 2 / 4) = 5
    const plan = planActivityRuns(reps, {
      budgetUsd: 2,
      perProfile: 10,
      batchSize: 50,
    });
    expect(plan.runs[0]?.input.maxItems).toBe(5);
    expect(plan.repsSkipped).toBe(0);
    expect(plan.estimatedUsd).toBe(2);
  });

  it("then drops reps by role priority, pinned first", () => {
    const reps = [
      rep(1, { role: "sdr_bdr" }),
      rep(2, { role: null, pinned: true }),
      rep(3, { role: "ceo_founder" }),
      rep(4, { role: "ae", lastSignalAt: new Date("2026-10-10T00:00:00Z") }),
      rep(5, { role: "ae" }),
    ];
    // per floors at 3 → $0.012/rep; budget $0.036 keeps 3 reps
    const plan = planActivityRuns(reps, {
      budgetUsd: 0.036,
      perProfile: 10,
      batchSize: 50,
    });
    expect(plan.runs[0]?.input.maxItems).toBe(3);
    expect(plan.repsPlanned).toBe(3);
    expect(plan.repsSkipped).toBe(2);
    expect(plan.runs[0]?.repIds).toEqual(["rep002", "rep003", "rep004"]);
  });

  it("splits baseline and steady reps into homogeneous batches per kind", () => {
    const reps = [rep(1), rep(2, { baseline: true }), rep(3)];
    const plan = planActivityRuns(reps, {
      budgetUsd: 8,
      perProfile: 10,
      batchSize: 50,
    });
    const summary = plan.runs.map((r) => [
      r.purpose,
      r.batchNo,
      r.isBaseline,
      r.repIds,
    ]);
    expect(summary).toEqual([
      ["reactions", 1, false, ["rep001", "rep003"]],
      ["reactions", 2, true, ["rep002"]],
      ["comments", 1, false, ["rep001", "rep003"]],
      ["comments", 2, true, ["rep002"]],
    ]);
  });

  it("clamps the batch size and keeps the run count within maxConcurrentRuns", () => {
    const reps = Array.from({ length: 250 }, (_, i) => rep(i + 1));
    const small = planActivityRuns(reps, {
      budgetUsd: 100,
      perProfile: 10,
      batchSize: 1,
    });
    // batch 10 would be 50 runs; raised until ≤ 20
    expect(small.runs.length).toBeLessThanOrEqual(20);
    expect(small.runs.every((r) => Array.isArray(r.input.profiles))).toBe(true);
    const few = planActivityRuns(reps.slice(0, 30), {
      budgetUsd: 100,
      perProfile: 10,
      batchSize: 1,
    });
    expect(few.runs.map((r) => r.repIds.length)).toEqual([
      10, 10, 10, 10, 10, 10,
    ]);
  });
});

describe("profile scraper runs", () => {
  it("enrichment sends { urls } only, in batches of 10 (free-plan item cap)", () => {
    const persons = Array.from({ length: 25 }, (_, i) => ({
      id: `p${i}`,
      url: `https://www.linkedin.com/in/author-example-${i}`,
    }));
    const runs = planEnrichmentRuns(persons, 1);
    expect(runs).toHaveLength(3);
    expect(Object.keys(runs[0]?.input ?? {})).toEqual(["urls"]);
    expect(runs[0]).toMatchObject({
      purpose: "enrich_authors",
      batchNo: 1,
      actorName: "harvestapi~linkedin-profile-scraper",
      maxItems: 10,
      maxChargeUsd: 0.05,
    });
    expect(runs[2]?.personIds).toHaveLength(5);
    expect(runs[2]?.batchNo).toBe(3);
  });

  it("re-checks send { urls } only with the rep ids", () => {
    const runs = planRecheckRuns(
      [
        {
          id: "r1",
          linkedinUrl: "https://www.linkedin.com/in/ACwAAExampleRepUrn0001",
        },
      ],
      3,
    );
    expect(runs[0]?.input).toEqual({
      urls: ["https://www.linkedin.com/in/ACwAAExampleRepUrn0001"],
    });
    expect(runs[0]).toMatchObject({
      purpose: "roster_recheck",
      batchNo: 3,
      repIds: ["r1"],
    });
  });
});

describe("planRosterRuns", () => {
  it("builds the four employees queries per competitor, numbered by batchNo", () => {
    const urls = ["https://www.linkedin.com/company/example-one"];
    const runs = planRosterRuns([{ id: "cmp_1", linkedinUrl: urls[0]! }]);
    expect(runs.map((r) => r.purpose)).toEqual([
      "roster_sales",
      "roster_leaders",
      "roster_solutions",
      "roster_account_mgmt",
    ]);
    expect(runs.every((r) => r.batchNo === 1 && r.competitorId === "cmp_1")).toBe(
      true,
    );
    const common = {
      companies: urls,
      profileScraperMode: "Short ($4 per 1k)",
      companyBatchMode: "all_at_once",
    };
    expect(runs[0]?.input).toEqual({
      ...common,
      functionIds: ["25", "4"],
      maxItems: 300,
    });
    expect(runs[1]?.input).toEqual({
      ...common,
      seniorityLevelIds: ["310", "320"],
      maxItems: 60,
    });
    expect(runs[2]?.input).toMatchObject({ ...common, maxItems: 100 });
    expect(runs[2]?.input.jobTitles).toContain("Solutions Engineer");
    expect(runs[3]?.input).toMatchObject({ ...common, maxItems: 100 });
    expect(runs[3]?.input.jobTitles).toEqual([
      "Account Manager",
      "Technical Account Manager",
      "Customer Success Manager",
    ]);
    expect(runs.map((r) => r.maxChargeUsd)).toEqual([1.32, 0.27, 0.44, 0.44]);
    expect(rosterPlanCostUsd(runs)).toBe(2.47);
    expect(
      runs.every(
        (r) => r.actorName === "harvestapi~linkedin-company-employees",
      ),
    ).toBe(true);
  });

  it("gives every competitor its own runs and batch number", () => {
    const runs = planRosterRuns([
      { id: "cmp_1", linkedinUrl: "https://www.linkedin.com/company/one" },
      { id: "cmp_2", linkedinUrl: "https://www.linkedin.com/company/two" },
    ]);
    expect(runs).toHaveLength(8);
    expect(
      runs.map((r) => `${r.purpose}:${r.batchNo}:${r.competitorId}`),
    ).toContain("roster_sales:2:cmp_2");
    expect(runs[4]?.input.companies).toEqual([
      "https://www.linkedin.com/company/two",
    ]);
    expect(rosterPlanCostUsd(runs)).toBe(4.94);
  });
});

describe("effectiveMonitorState", () => {
  const now = new Date("2026-10-13T15:00:00Z");
  const DAY = 86_400_000;
  const since = new Date(now.getTime() - 60 * DAY);

  it("keeps a recently scanned (rep, kind) steady", () => {
    const state = {
      monitoredSince: since,
      lastSuccessAt: new Date(now.getTime() - DAY),
    };
    expect(effectiveMonitorState(state, now)).toEqual(state);
  });

  it("keeps a weekly scan day steady (7 days plus Hobby drift)", () => {
    const state = {
      monitoredSince: since,
      lastSuccessAt: new Date(now.getTime() - 7 * DAY - 2 * 3_600_000),
    };
    expect(effectiveMonitorState(state, now)).toEqual(state);
  });

  it("re-baselines a (rep, kind) not scanned for over a week (role off, competitor paused)", () => {
    const stale = new Date(now.getTime() - 11 * DAY);
    expect(
      effectiveMonitorState(
        { monitoredSince: since, lastSuccessAt: stale },
        now,
      ),
    ).toEqual({ monitoredSince: null, lastSuccessAt: stale });
  });

  it("a stale monitor plans a baseline batch", () => {
    const stale = effectiveMonitorState(
      {
        monitoredSince: since,
        lastSuccessAt: new Date(now.getTime() - 21 * DAY),
      },
      now,
    );
    const plan = planActivityRuns(
      [
        {
          id: "r1",
          linkedinUrl: "https://www.linkedin.com/in/ACwAAExampleRepUrn0001",
          role: "sdr_bdr",
          pinned: false,
          lastSignalAt: null,
          monitors: { reaction: stale, comment: stale },
        },
      ],
      { budgetUsd: 10, perProfile: 10, batchSize: 50 },
    );
    expect(plan.runs.map((r) => r.isBaseline)).toEqual([true, true]);
  });
});

describe("planDigRuns (CEO lead digs)", () => {
  const o = { budgetUsd: 3, perProfile: 50, maxDigs: 5, batchSize: 50 };

  it("pulls the competitor's reps deeper, as baseline rows tagged with the competitor", () => {
    const plan = planDigRuns(
      [
        {
          competitorId: "comp_a",
          reps: [rep(2), rep(1, { role: "sales_leader" })],
        },
      ],
      o,
    );
    expect(plan.skipped).toEqual([]);
    expect(plan.digs).toEqual([
      {
        competitorId: "comp_a",
        repIds: ["rep001", "rep002"], // sales leader first
        repsSkipped: 0,
        estimatedUsd: 0.4,
      },
    ]);
    expect(plan.runs.map((r) => r.purpose)).toEqual([
      "dig_reactions",
      "dig_comments",
    ]);
    expect(plan.runs[0]).toMatchObject({
      batchNo: 1,
      actorName: "harvestapi~linkedin-profile-reactions",
      isBaseline: true,
      competitorId: "comp_a",
      repIds: ["rep001", "rep002"],
      maxItems: 100,
      maxChargeUsd: 0.22,
      input: {
        profiles: [rep(1).linkedinUrl, rep(2).linkedinUrl],
        maxItems: 50,
        postedLimit: "3months",
      },
    });
  });

  it("caps the number of digs per scan", () => {
    const plan = planDigRuns(
      [
        { competitorId: "comp_a", reps: [rep(1)] },
        { competitorId: "comp_b", reps: [rep(2)] },
      ],
      { ...o, maxDigs: 1 },
    );
    expect(plan.digs.map((d) => d.competitorId)).toEqual(["comp_a"]);
    expect(plan.skipped).toEqual([
      { competitorId: "comp_b", reason: "max_digs" },
    ]);
  });

  it("keeps reps while the worst case fits the budget, shared across digs", () => {
    // 50 items x ($0.002 + $0.002) = $0.20 per rep.
    const plan = planDigRuns(
      [
        { competitorId: "comp_a", reps: [rep(1), rep(2), rep(3)] },
        { competitorId: "comp_b", reps: [rep(4)] },
      ],
      { ...o, budgetUsd: 0.5 },
    );
    expect(plan.digs).toEqual([
      expect.objectContaining({
        competitorId: "comp_a",
        repIds: ["rep001", "rep002"],
        repsSkipped: 1,
      }),
    ]);
    expect(plan.skipped).toEqual([
      { competitorId: "comp_b", reason: "budget" },
    ]);
    expect(plan.estimatedUsd).toBe(0.4);
  });

  it("no reps -> no_reps; zero budget or zero digs -> nothing planned", () => {
    expect(
      planDigRuns([{ competitorId: "comp_a", reps: [] }], o).skipped,
    ).toEqual([{ competitorId: "comp_a", reason: "no_reps" }]);
    expect(
      planDigRuns([{ competitorId: "comp_a", reps: [rep(1)] }], {
        ...o,
        budgetUsd: 0,
      }).runs,
    ).toEqual([]);
    expect(
      planDigRuns([{ competitorId: "comp_a", reps: [rep(1)] }], {
        ...o,
        maxDigs: 0,
      }).skipped,
    ).toEqual([{ competitorId: "comp_a", reason: "max_digs" }]);
  });

  it("the runs' charge caps (headroom + per-run rounding) never exceed the budget", () => {
    const sumCaps = (p: ReturnType<typeof planDigRuns>) =>
      Math.round(p.runs.reduce((n, r) => n + r.maxChargeUsd, 0) * 100) / 100;

    // $0.20 = 1 rep's items, but its two runs are capped at $0.11 each.
    const tight = planDigRuns([{ competitorId: "comp_a", reps: [rep(1)] }], {
      ...o,
      budgetUsd: 0.2,
    });
    expect(sumCaps(tight)).toBeLessThanOrEqual(0.2);
    expect(tight.skipped).toEqual([
      { competitorId: "comp_a", reason: "budget" },
    ]);

    // Defaults: $3 across 15 reps (+ a second competitor sharing it).
    const reps = Array.from({ length: 15 }, (_, i) => rep(i + 1));
    const plan = planDigRuns(
      [
        { competitorId: "comp_a", reps },
        { competitorId: "comp_b", reps: [rep(40), rep(41)] },
      ],
      { ...o, batchSize: 10 },
    );
    expect(sumCaps(plan)).toBeLessThanOrEqual(3);
    expect(plan.digs[0]?.repIds).toHaveLength(13);
  });

  it("keeps the whole dig phase within maxConcurrentRuns (batches grow, then digs wait)", () => {
    const competitors = Array.from({ length: 20 }, (_, c) => ({
      competitorId: `comp_${String(c).padStart(2, "0")}`,
      reps: Array.from({ length: 30 }, (_, i) => rep(c * 100 + i + 1)),
    }));
    const plan = planDigRuns(competitors, {
      budgetUsd: 50,
      perProfile: 5,
      maxDigs: 20,
      batchSize: 10,
    });
    expect(plan.runs.length).toBeLessThanOrEqual(20);
    expect(plan.runs.length).toBeGreaterThan(0);
    // Every planned dig keeps all its reps (in one batch per kind) ...
    for (const d of plan.digs) expect(d.repIds).toHaveLength(30);
    // ... and the digs that do not fit wait for the next scan.
    expect(plan.digs).toHaveLength(10);
    expect(plan.skipped.filter((s) => s.reason === "max_digs")).toHaveLength(
      10,
    );
  });

  it("numbers batches per purpose across competitors", () => {
    const plan = planDigRuns(
      [
        { competitorId: "comp_a", reps: [rep(1)] },
        { competitorId: "comp_b", reps: [rep(2)] },
      ],
      o,
    );
    expect(plan.runs.map((r) => `${r.purpose}#${r.batchNo}`)).toEqual([
      "dig_reactions#1",
      "dig_comments#1",
      "dig_reactions#2",
      "dig_comments#2",
    ]);
  });
});
