import "server-only";

import {
  RADAR_ACTIVITY,
  RADAR_ACTORS,
  RADAR_CEO_LEADS,
  RADAR_ENRICH,
  RADAR_PRICES_USD,
  RADAR_ROSTER,
  REP_ROLE_PRIORITY,
  type RadarActorName,
} from "./config";
import type {
  ActivityPurpose,
  DigPurpose,
  DigSkipReason,
  JsonValue,
  RunPurpose,
  SignalKind,
  TrackedRole,
} from "./types";

// Pure run planning (docs/competitor-radar.md section 5 WP2). Every input
// object has exactly the keys each actor's input schema expects; the profile
// scraper gets { urls } ONLY (two id fields return every profile twice).

export type RepMonitorState = {
  monitoredSince: Date | null;
  lastSuccessAt: Date | null;
};

export type PlannableRep = {
  id: string;
  linkedinUrl: string;
  role: TrackedRole | null;
  pinned: boolean;
  lastSignalAt: Date | null;
  monitors: Partial<Record<SignalKind, RepMonitorState>>;
};

export type PlannedRun = {
  purpose: RunPurpose;
  batchNo: number;
  actorName: RadarActorName;
  input: Record<string, JsonValue>;
  repIds: string[];
  personIds: string[];
  isBaseline: boolean;
  // dig_* runs only: the competitor whose reps are dug.
  competitorId?: string | null;
  maxItems: number;
  maxChargeUsd: number;
  timeoutSecs: number;
};

const ACTIVITY_KINDS: ReadonlyArray<{
  purpose: ActivityPurpose;
  kind: SignalKind;
  actorName: RadarActorName;
  price: number;
}> = [
  {
    purpose: "reactions",
    kind: "reaction",
    actorName: RADAR_ACTORS.reactions,
    price: RADAR_PRICES_USD.reaction,
  },
  {
    purpose: "comments",
    kind: "comment",
    actorName: RADAR_ACTORS.comments,
    price: RADAR_PRICES_USD.comment,
  },
];

const EPS = 1e-9;

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// Rounded UP to the cent: rounding to nearest could cap a small run below
// the price of its own items (10 profiles x $0.004 x 1.1 = $0.044 -> $0.04).
function chargeFor(items: number, price: number): number {
  return (
    Math.ceil(items * price * RADAR_ACTIVITY.chargeHeadroom * 100 - EPS) / 100
  );
}

export function runTimeoutSecsFor(purpose: RunPurpose): number {
  switch (purpose) {
    case "reactions":
    case "comments":
    case "dig_reactions":
    case "dig_comments":
      return RADAR_ACTIVITY.runTimeoutSecs;
    case "enrich_authors":
      return RADAR_ENRICH.runTimeoutSecs;
    case "roster_sales":
    case "roster_leaders":
    case "roster_solutions":
    case "roster_account_mgmt":
    case "roster_recheck":
      return RADAR_ROSTER.runTimeoutSecs;
  }
}

function rolePriority(rep: PlannableRep): number {
  if (rep.role === null) return REP_ROLE_PRIORITY.length;
  const index = REP_ROLE_PRIORITY.indexOf(rep.role);
  return index === -1 ? REP_ROLE_PRIORITY.length : index;
}

// Pinned first, then REP_ROLE_PRIORITY (null role last), then the most
// recently productive reps, then id for determinism.
export function compareRepPriority(a: PlannableRep, b: PlannableRep): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  const role = rolePriority(a) - rolePriority(b);
  if (role !== 0) return role;
  const at = a.lastSignalAt?.getTime() ?? null;
  const bt = b.lastSignalAt?.getTime() ?? null;
  if (at !== bt) {
    if (at === null) return 1;
    if (bt === null) return -1;
    return bt - at;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

// A monitor whose last successful run is older than
// RADAR_ACTIVITY.rebaselineAfterDays is treated as never baselined: the rep
// was not monitored for a while (role switched off, competitor paused, budget
// truncation), and its backlog must not be posted signal by signal.
export function effectiveMonitorState(
  state: RepMonitorState,
  now: Date,
): RepMonitorState {
  const cutoff =
    now.getTime() - RADAR_ACTIVITY.rebaselineAfterDays * 24 * 60 * 60 * 1000;
  if (state.lastSuccessAt === null || state.lastSuccessAt.getTime() < cutoff) {
    return { monitoredSince: null, lastSuccessAt: state.lastSuccessAt };
  }
  return state;
}

function isBaselineFor(rep: PlannableRep, kind: SignalKind): boolean {
  const monitor = rep.monitors[kind];
  return (monitor?.monitoredSince ?? null) === null;
}

export function planActivityRuns(
  reps: readonly PlannableRep[],
  o: { budgetUsd: number; perProfile: number; batchSize: number },
): {
  runs: PlannedRun[];
  repsPlanned: number;
  repsSkipped: number;
  estimatedUsd: number;
} {
  const ordered = [...reps].sort(compareRepPriority);
  const pricePerItem = RADAR_PRICES_USD.reaction + RADAR_PRICES_USD.comment;

  // EPS absorbs float noise (100 × 5 × 0.004 must equal a $2 budget).
  let per = Math.max(1, Math.floor(o.perProfile));
  const cost = ordered.length * per * pricePerItem;
  if (cost > o.budgetUsd + EPS) {
    per = Math.max(
      RADAR_ACTIVITY.minPerProfile,
      Math.floor((per * o.budgetUsd) / cost + EPS),
    );
  }
  const perRepCost = per * pricePerItem;
  let kept = ordered;
  if (ordered.length * perRepCost > o.budgetUsd + EPS) {
    kept = ordered.slice(
      0,
      Math.max(0, Math.floor(o.budgetUsd / perRepCost + EPS)),
    );
  }

  const groups: Array<{
    spec: (typeof ACTIVITY_KINDS)[number];
    isBaseline: boolean;
    reps: PlannableRep[];
  }> = [];
  for (const spec of ACTIVITY_KINDS) {
    const steady = kept.filter((r) => !isBaselineFor(r, spec.kind));
    const baseline = kept.filter((r) => isBaselineFor(r, spec.kind));
    if (steady.length > 0)
      groups.push({ spec, isBaseline: false, reps: steady });
    if (baseline.length > 0) {
      groups.push({ spec, isBaseline: true, reps: baseline });
    }
  }

  let size = Math.min(
    Math.max(Math.floor(o.batchSize), 10),
    RADAR_ACTIVITY.maxBatchSize,
  );
  const runCount = (s: number) =>
    groups.reduce((sum, g) => sum + Math.ceil(g.reps.length / s), 0);
  const largest = groups.reduce((max, g) => Math.max(max, g.reps.length), 0);
  while (runCount(size) > RADAR_ACTIVITY.maxConcurrentRuns && size < largest) {
    size += 10;
  }

  const runs: PlannedRun[] = [];
  const nextBatch: Record<ActivityPurpose, number> = {
    reactions: 1,
    comments: 1,
  };
  for (const group of groups) {
    for (const batch of chunk(group.reps, size)) {
      const maxItems = batch.length * per;
      runs.push({
        purpose: group.spec.purpose,
        batchNo: nextBatch[group.spec.purpose]++,
        actorName: group.spec.actorName,
        input: {
          profiles: batch.map((r) => r.linkedinUrl),
          maxItems: per,
          postedLimit: RADAR_ACTIVITY.postedLimit,
        },
        repIds: batch.map((r) => r.id),
        personIds: [],
        isBaseline: group.isBaseline,
        maxItems,
        maxChargeUsd: chargeFor(maxItems, group.spec.price),
        timeoutSecs: RADAR_ACTIVITY.runTimeoutSecs,
      });
    }
  }

  return {
    runs,
    repsPlanned: kept.length,
    repsSkipped: ordered.length - kept.length,
    estimatedUsd: round2(kept.length * perRepCost),
  };
}

export function planEnrichmentRuns(
  persons: ReadonlyArray<{ id: string; url: string }>,
  firstBatchNo: number,
): PlannedRun[] {
  return chunk(persons, RADAR_ENRICH.batchSize).map((batch, i) => ({
    purpose: "enrich_authors",
    batchNo: firstBatchNo + i,
    actorName: RADAR_ACTORS.profiles,
    input: { urls: batch.map((p) => p.url) },
    repIds: [],
    personIds: batch.map((p) => p.id),
    isBaseline: false,
    maxItems: batch.length,
    maxChargeUsd: chargeFor(batch.length, RADAR_PRICES_USD.profile),
    timeoutSecs: RADAR_ENRICH.runTimeoutSecs,
  }));
}

// One run per (competitor, query): batchNo numbers the competitors, so the
// (scanId, purpose, batchNo) key stays unique and a run's competitorId says
// whose roster it loaded.
export function planRosterRuns(
  competitors: ReadonlyArray<{ id: string; linkedinUrl: string }>,
): PlannedRun[] {
  const common = {
    profileScraperMode: RADAR_ROSTER.profileScraperMode,
    companyBatchMode: RADAR_ROSTER.companyBatchMode,
  };
  const q = RADAR_ROSTER.queries;
  const specs: Array<{
    purpose: RunPurpose;
    maxItems: number;
    query: Record<string, JsonValue>;
  }> = [
    {
      purpose: "roster_sales",
      maxItems: q.roster_sales.maxItems,
      query: { functionIds: [...q.roster_sales.functionIds] },
    },
    {
      purpose: "roster_leaders",
      maxItems: q.roster_leaders.maxItems,
      query: { seniorityLevelIds: [...q.roster_leaders.seniorityLevelIds] },
    },
    {
      purpose: "roster_solutions",
      maxItems: q.roster_solutions.maxItems,
      query: { jobTitles: [...q.roster_solutions.jobTitles] },
    },
    {
      purpose: "roster_account_mgmt",
      maxItems: q.roster_account_mgmt.maxItems,
      query: { jobTitles: [...q.roster_account_mgmt.jobTitles] },
    },
  ];
  return competitors.flatMap((c, i) =>
    specs.map((s) => ({
      purpose: s.purpose,
      batchNo: i + 1,
      actorName: RADAR_ACTORS.employees,
      input: {
        companies: [c.linkedinUrl],
        ...s.query,
        maxItems: s.maxItems,
        ...common,
      },
      repIds: [],
      personIds: [],
      isBaseline: false,
      competitorId: c.id,
      maxItems: s.maxItems,
      maxChargeUsd: chargeFor(s.maxItems, RADAR_PRICES_USD.employee),
      timeoutSecs: RADAR_ROSTER.runTimeoutSecs,
    })),
  );
}

// Worst-case Apify spend of a planned roster scan.
export function rosterPlanCostUsd(runs: readonly PlannedRun[]): number {
  return Math.round(runs.reduce((n, r) => n + r.maxChargeUsd, 0) * 100) / 100;
}

export function planRecheckRuns(
  reps: ReadonlyArray<{ id: string; linkedinUrl: string }>,
  firstBatchNo: number,
): PlannedRun[] {
  return chunk(reps, RADAR_ROSTER.recheckBatchSize).map((batch, i) => ({
    purpose: "roster_recheck",
    batchNo: firstBatchNo + i,
    actorName: RADAR_ACTORS.profiles,
    input: { urls: batch.map((r) => r.linkedinUrl) },
    repIds: batch.map((r) => r.id),
    personIds: [],
    isBaseline: false,
    maxItems: batch.length,
    maxChargeUsd: chargeFor(batch.length, RADAR_PRICES_USD.profile),
    timeoutSecs: RADAR_ROSTER.runTimeoutSecs,
  }));
}

// ---- CEO lead digs (docs/competitor-radar.md 4.8) ----

export type DigCompetitor = {
  competitorId: string;
  // The competitor's active, monitored, non-CEO reps (any order).
  reps: readonly PlannableRep[];
};

export type PlannedDig = {
  competitorId: string;
  repIds: string[];
  // Reps the competitor had but the budget left out (still "checked" by the
  // stored-signal pass, never pulled).
  repsSkipped: number;
  estimatedUsd: number;
};

export type DigPlan = {
  digs: PlannedDig[];
  runs: PlannedRun[];
  skipped: Array<{ competitorId: string; reason: DigSkipReason }>;
  estimatedUsd: number;
};

const DIG_KINDS: ReadonlyArray<{
  purpose: DigPurpose;
  actorName: RadarActorName;
  price: number;
}> = [
  {
    purpose: "dig_reactions",
    actorName: RADAR_ACTORS.reactions,
    price: RADAR_PRICES_USD.reaction,
  },
  {
    purpose: "dig_comments",
    actorName: RADAR_ACTORS.comments,
    price: RADAR_PRICES_USD.comment,
  },
];

// One dig = one competitor's reps, pulled deeper (perProfile items each,
// postedLimit RADAR_CEO_LEADS.digPostedLimit), covering every queued lead of
// that competitor. Competitors are taken in the given order (oldest lead
// first). At most maxDigs digs; reps are kept in compareRepPriority order
// while the sum of the runs' Apify charge caps (maxChargeUsd, headroom and
// per-run rounding included) fits budgetUsd, shared by all digs of the scan:
// budgetUsd is a true worst case. Batches grow (like planActivityRuns) until
// all digs fit RADAR_ACTIVITY.maxConcurrentRuns; digs that still do not fit
// wait ("max_digs"). Dig rows are baseline rows: stored and tiered, never
// posted one by one.
export function planDigRuns(
  competitors: readonly DigCompetitor[],
  o: {
    budgetUsd: number;
    perProfile: number;
    maxDigs: number;
    batchSize: number;
  },
): DigPlan {
  const per = Math.max(1, Math.floor(o.perProfile));
  const perRepCost =
    per * (RADAR_PRICES_USD.reaction + RADAR_PRICES_USD.comment);
  const minSize = Math.min(
    Math.max(Math.floor(o.batchSize), 10),
    RADAR_ACTIVITY.maxBatchSize,
  );
  // Worst-case charge of digging `reps` reps in batches of `size`.
  const capFor = (reps: number, size: number): number => {
    let total = 0;
    for (const spec of DIG_KINDS) {
      for (let left = reps; left > 0; left -= size) {
        total += chargeFor(Math.min(left, size) * per, spec.price);
      }
    }
    return total;
  };
  const plan: DigPlan = { digs: [], runs: [], skipped: [], estimatedUsd: 0 };
  let budgetLeft = Math.max(0, o.budgetUsd);
  const chosen: Array<{
    competitorId: string;
    kept: PlannableRep[];
    total: number;
  }> = [];

  for (const c of competitors) {
    if (c.reps.length === 0) {
      plan.skipped.push({ competitorId: c.competitorId, reason: "no_reps" });
      continue;
    }
    if (chosen.length >= Math.max(0, Math.floor(o.maxDigs))) {
      plan.skipped.push({ competitorId: c.competitorId, reason: "max_digs" });
      continue;
    }
    // Caps at the smallest batch size: larger batches only lower the sum
    // (ceil(a + b) <= ceil(a) + ceil(b)), so the budget holds after growth.
    const ordered = [...c.reps].sort(compareRepPriority);
    let affordable = Math.min(
      ordered.length,
      Math.floor(budgetLeft / perRepCost + EPS),
    );
    while (affordable > 0 && capFor(affordable, minSize) > budgetLeft + EPS) {
      affordable -= 1;
    }
    if (affordable <= 0) {
      plan.skipped.push({ competitorId: c.competitorId, reason: "budget" });
      continue;
    }
    budgetLeft -= capFor(affordable, minSize);
    chosen.push({
      competitorId: c.competitorId,
      kept: ordered.slice(0, affordable),
      total: ordered.length,
    });
  }

  // Concurrency: grow the batch size, then drop the last digs, until every
  // run of the dig phase can run at once.
  const runCount = (size: number) =>
    chosen.reduce(
      (sum, d) => sum + DIG_KINDS.length * Math.ceil(d.kept.length / size),
      0,
    );
  const largest = chosen.reduce((max, d) => Math.max(max, d.kept.length), 0);
  let size = minSize;
  while (runCount(size) > RADAR_ACTIVITY.maxConcurrentRuns) {
    if (size < Math.min(largest, RADAR_ACTIVITY.maxBatchSize)) {
      size = Math.min(size + 10, RADAR_ACTIVITY.maxBatchSize);
      continue;
    }
    const dropped = chosen.pop();
    if (!dropped) break;
    plan.skipped.push({
      competitorId: dropped.competitorId,
      reason: "max_digs",
    });
  }

  const nextBatch: Record<DigPurpose, number> = {
    dig_reactions: 1,
    dig_comments: 1,
  };
  for (const d of chosen) {
    const cost = d.kept.length * perRepCost;
    plan.estimatedUsd += cost;
    plan.digs.push({
      competitorId: d.competitorId,
      repIds: d.kept.map((r) => r.id),
      repsSkipped: d.total - d.kept.length,
      estimatedUsd: round2(cost),
    });
    for (const spec of DIG_KINDS) {
      for (const batch of chunk(d.kept, size)) {
        const maxItems = batch.length * per;
        plan.runs.push({
          purpose: spec.purpose,
          batchNo: nextBatch[spec.purpose]++,
          actorName: spec.actorName,
          input: {
            profiles: batch.map((r) => r.linkedinUrl),
            maxItems: per,
            postedLimit: RADAR_CEO_LEADS.digPostedLimit,
          },
          repIds: batch.map((r) => r.id),
          personIds: [],
          isBaseline: true,
          competitorId: d.competitorId,
          maxItems,
          maxChargeUsd: chargeFor(maxItems, spec.price),
          timeoutSecs: RADAR_ACTIVITY.runTimeoutSecs,
        });
      }
    }
  }
  plan.estimatedUsd = round2(plan.estimatedUsd);
  return plan;
}
