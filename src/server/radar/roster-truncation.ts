import "server-only";

import { RADAR_ROSTER } from "./config";
import { companySlugFromUrl } from "./linkedin";
import { ROSTER_PURPOSES, type JsonValue, type RosterPurpose } from "./types";

// Roster truncation (production bug 2026-10-13). On Apify's FREE plan
// harvestapi~linkedin-company-employees stops at 25 items per run, logs
// "Free users are limited up to 25 items per run" and still SUCCEEDS with an
// empty statusMessage. A short roster run is not a complete roster: the people
// it did not return must never be treated as "missing from the roster"
// (re-check -> departed / out_of_scope). Pure: no db, no env, no fetch.
//
// A truncated roster run stays status "processed" (what it returned is real
// and is ingested) with one of these error codes; it is not a failed run.

export const ROSTER_TRUNCATION_ERRORS = [
  // The free plan's per-run cap: the run returned exactly the cap, or its
  // statusMessage / an error row / the run log mentions the free-plan limit.
  "apify_plan_limit",
  // Fewer items than the actor's own reported total, for another reason.
  "roster_truncated",
] as const;
export type RosterTruncationError = (typeof ROSTER_TRUNCATION_ERRORS)[number];

export const ROSTER_QUERY_LABELS: Record<RosterPurpose, string> = {
  roster_sales: "Sales & BD",
  roster_leaders: "Leaders",
  roster_solutions: "Solutions engineers",
  roster_account_mgmt: "Account managers",
};

export const ROSTER_TRUNCATION_IMPACT =
  "Departure checks were skipped for the affected competitors; new people it did return were added.";

function objectOf(
  value: JsonValue | undefined,
): Record<string, JsonValue> | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return null;
  return value;
}

function rosterPurposeOf(purpose: string): RosterPurpose | null {
  return ROSTER_PURPOSES.find((p) => p === purpose) ?? null;
}

// The search's total matches as the employees actor reports it on every item:
// item._meta.pagination.totalElements (e.g. 365 for the sales query).
export function rosterItemTotal(item: JsonValue): number | null {
  const total = objectOf(
    objectOf(objectOf(item)?._meta)?.pagination,
  )?.totalElements;
  if (typeof total === "number" && Number.isInteger(total) && total >= 0) {
    return total;
  }
  if (typeof total === "string" && /^\d{1,9}$/.test(total)) {
    return Number(total);
  }
  return null;
}

export function maxTotal(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

// A roster run is truncated when it returned fewer people than it asked for
// (maxItems) AND there is evidence the search had more:
//   - an item's _meta.pagination.totalElements > itemsReturned, or
//   - itemsReturned equals the free plan's known per-run cap (25), or
//   - the statusMessage, an error row or the run log mentions the limit.
// A reported total <= itemsReturned overrides the cap / limit-text evidence.
// Returns the error code to record, or null for a complete run.
export function detectRosterTruncation(a: {
  itemsReturned: number;
  maxItems: number | null;
  totalAvailable: number | null;
  limitText: boolean;
  freePlanCap?: number;
}): RosterTruncationError | null {
  if (a.maxItems !== null && a.itemsReturned >= a.maxItems) return null;
  // The actor's own total says the run returned everyone the search has: a
  // complete roster, even at exactly the cap or with the free-plan log line.
  if (a.totalAvailable !== null && a.totalAvailable <= a.itemsReturned) {
    return null;
  }
  const cap = a.freePlanCap ?? RADAR_ROSTER.freePlanItemCap;
  if (a.limitText || a.itemsReturned === cap) return "apify_plan_limit";
  if (a.totalAvailable !== null && a.totalAvailable > a.itemsReturned) {
    return "roster_truncated";
  }
  return null;
}

export type RosterRunTruncationFields = {
  purpose: string;
  status: string;
  error: string | null;
};

export function isTruncatedRosterRun(r: RosterRunTruncationFields): boolean {
  return (
    rosterPurposeOf(r.purpose) !== null &&
    r.status === "processed" &&
    ROSTER_TRUNCATION_ERRORS.some((e) => e === r.error)
  );
}

export type RosterTruncationQuery = {
  purpose: RosterPurpose;
  label: string;
  returned: number;
  // People the search has, capped at what the run asked for (what a paid
  // plan would load); maxItems when the actor reported no total.
  available: number;
  availableExact: boolean;
  planCapped: boolean;
};

export type RosterTruncationSummary = {
  returned: number;
  available: number;
  availableExact: boolean;
  planCapped: number;
  freePlanCap: number;
  queries: RosterTruncationQuery[];
};

export function summarizeRosterTruncation(
  runs: ReadonlyArray<
    RosterRunTruncationFields & {
      itemCount: number;
      maxItems: number | null;
      totalAvailable: number | null;
    }
  >,
): RosterTruncationSummary | null {
  const queries: RosterTruncationQuery[] = [];
  for (const r of runs) {
    const purpose = rosterPurposeOf(r.purpose);
    if (!purpose || !isTruncatedRosterRun(r)) continue;
    const exact = r.totalAvailable !== null && r.totalAvailable > r.itemCount;
    const reported = exact ? r.totalAvailable : null;
    const available =
      reported !== null
        ? Math.min(reported, r.maxItems ?? reported)
        : (r.maxItems ?? r.itemCount);
    queries.push({
      purpose,
      label: ROSTER_QUERY_LABELS[purpose],
      returned: r.itemCount,
      available: Math.max(available, r.itemCount),
      availableExact: exact,
      planCapped: r.error === "apify_plan_limit",
    });
  }
  if (queries.length === 0) return null;
  queries.sort(
    (a, b) =>
      ROSTER_PURPOSES.indexOf(a.purpose) - ROSTER_PURPOSES.indexOf(b.purpose),
  );
  return {
    returned: queries.reduce((n, q) => n + q.returned, 0),
    available: queries.reduce((n, q) => n + q.available, 0),
    availableExact: queries.every((q) => q.availableExact),
    planCapped: queries.filter((q) => q.planCapped).length,
    freePlanCap: RADAR_ROSTER.freePlanItemCap,
    queries,
  };
}

function people(n: number): string {
  return n === 1 ? "person" : "people";
}

// "Roster incomplete: Apify returned 25 of 365 people (free plan caps this
// search at 25 per run). Upgrade Apify to load the full roster."
export function rosterTruncationNotice(s: RosterTruncationSummary): string {
  const several = s.queries.length > 1;
  const of = `${s.returned} of ${s.availableExact ? "" : "up to "}${s.available} ${people(s.available)}`;
  // The free-plan sentence covers the total only when every truncated search
  // hit the plan cap; with mixed causes it names how many did.
  if (s.planCapped === s.queries.length) {
    const what = several ? "these searches" : "this search";
    return `Roster incomplete: Apify returned ${of} (free plan caps ${what} at ${s.freePlanCap} per run). Upgrade Apify to load the full roster.`;
  }
  if (s.planCapped > 0) {
    return `Roster incomplete: Apify returned ${of} (free plan caps ${s.planCapped} of these ${s.queries.length} searches at ${s.freePlanCap} per run). Upgrade Apify to load the full roster.`;
  }
  const what = several ? "the searches" : "the search";
  return `Roster incomplete: Apify returned ${of} (${what} stopped before loading everyone).`;
}

// "Sales & BD 25 of 365 · Leaders 25 of up to 150"
export function rosterTruncationBreakdown(s: RosterTruncationSummary): string {
  return s.queries
    .map(
      (q) =>
        `${q.label} ${q.returned} of ${q.availableExact ? "" : "up to "}${q.available}`,
    )
    .join(" · ");
}

// The company URLs a roster run searched (input.companies), or null when the
// input does not say (then every competitor counts as affected).
export function rosterRunCompanies(input: JsonValue): string[] | null {
  const companies = objectOf(input)?.companies;
  if (!Array.isArray(companies) || companies.length === 0) return null;
  const urls = companies.filter((c): c is string => typeof c === "string");
  return urls.length === companies.length ? urls : null;
}

// Competitors whose roster is unknown this scan because a truncated run
// searched them: "all" when a run's companies cannot be resolved.
export function truncatedCompetitorIds(
  truncatedInputs: readonly JsonValue[],
  competitors: ReadonlyArray<{
    id: string;
    linkedinUrl: string;
    linkedinUniversalName: string;
  }>,
): string[] | "all" {
  const blocked = new Set<string>();
  for (const input of truncatedInputs) {
    const companies = rosterRunCompanies(input);
    if (!companies) return "all";
    for (const url of companies) {
      const slug = companySlugFromUrl(url)?.toLowerCase() ?? null;
      const hit = competitors.find(
        (c) =>
          c.linkedinUrl === url ||
          (slug !== null && c.linkedinUniversalName.toLowerCase() === slug),
      );
      if (!hit) return "all";
      blocked.add(hit.id);
    }
  }
  return [...blocked];
}
