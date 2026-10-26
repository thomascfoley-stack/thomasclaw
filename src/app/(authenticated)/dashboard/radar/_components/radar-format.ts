import { RADAR_DEFAULT_WINDOW } from "~/server/radar/config";
import {
  FEED_FILTERS,
  RADAR_WINDOWS,
  TRIAGE_BANDS,
  type FeedFilter,
  type RadarWindow,
  type TriageBand,
} from "~/server/radar/types";

// URL state and query inputs for the Radar page (docs/radar-redesign-plan.md
// 5.1). "accounts" (the old Signals tab) is an alias of "queue" so old links
// and Slack messages keep working.
export const RADAR_VIEWS = ["queue", "activity", "reps", "settings"] as const;
export type RadarView = (typeof RADAR_VIEWS)[number];

export type RadarParams = {
  view: RadarView;
  window: RadarWindow;
  icpOnly: boolean;
  companyId: string | null;
  competitorSlug: string | null;
  categorySlug: string | null;
  band: TriageBand | null;
  // Signal feed filter (docs/competitor-radar.md 4.9).
  feed: FeedFilter;
};

export const RADAR_FEED_PAGE_SIZE = 50;
export const RADAR_REP_EVENTS_PAGE_SIZE = 20;
export const RADAR_QUEUE_LIMIT = 300;
export const RADAR_FEED_ANCHOR_ID = "radar-feed";

const COMPANY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const COMPETITOR_SLUG_PATTERN = /^[a-z0-9-]{1,32}$/;
const CATEGORY_SLUG_PATTERN = /^[a-z0-9-]{1,40}$/;

function isOneOf<T extends string>(
  values: readonly T[],
  value: string | null | undefined,
): value is T {
  return (
    value !== null && value !== undefined && values.some((v) => v === value)
  );
}

export function parseRadarView(value: string | null | undefined): RadarView {
  if (value === "accounts") return "queue";
  return isOneOf(RADAR_VIEWS, value) ? value : "queue";
}

export function parseRadarWindow(
  value: string | null | undefined,
): RadarWindow {
  return isOneOf(RADAR_WINDOWS, value) ? value : RADAR_DEFAULT_WINDOW;
}

export function parseFeedFilter(value: string | null | undefined): FeedFilter {
  return isOneOf(FEED_FILTERS, value) ? value : "signals";
}

export function parseTriageBand(
  value: string | null | undefined,
): TriageBand | null {
  return isOneOf(TRIAGE_BANDS, value) ? value : null;
}

export function parseRadarParams(
  get: (key: string) => string | null | undefined,
): RadarParams {
  const company = get("company");
  const competitor = get("competitor");
  const category = get("category");
  return {
    view: parseRadarView(get("view")),
    window: parseRadarWindow(get("window")),
    icpOnly: get("icp") === "1",
    companyId: company && COMPANY_ID_PATTERN.test(company) ? company : null,
    competitorSlug:
      competitor && COMPETITOR_SLUG_PATTERN.test(competitor)
        ? competitor
        : null,
    categorySlug:
      category && CATEGORY_SLUG_PATTERN.test(category) ? category : null,
    band: parseTriageBand(get("band")),
    // "excluded=1" is the pre-quality "Show excluded" link.
    feed:
      get("feed") !== null && get("feed") !== undefined
        ? parseFeedFilter(get("feed"))
        : get("excluded") === "1"
          ? "excluded"
          : "signals",
  };
}

export function radarParamsToQuery(p: RadarParams): string {
  const q = new URLSearchParams();
  if (p.view !== "queue") q.set("view", p.view);
  if (p.window !== RADAR_DEFAULT_WINDOW) q.set("window", p.window);
  if (p.icpOnly) q.set("icp", "1");
  if (p.competitorSlug) q.set("competitor", p.competitorSlug);
  if (p.categorySlug) q.set("category", p.categorySlug);
  if (p.band) q.set("band", p.band);
  if (p.companyId) q.set("company", p.companyId);
  if (p.feed !== "signals") q.set("feed", p.feed);
  return q.toString();
}

export function radarSummaryInput(p: RadarParams): {
  window: RadarWindow;
  icpOnly: boolean;
} {
  return { window: p.window, icpOnly: p.icpOnly };
}

export function radarQueueInput(p: RadarParams): {
  window: RadarWindow;
  icpOnly: boolean;
  competitorSlug?: string;
  categorySlug?: string;
  band?: TriageBand;
  limit: number;
} {
  return {
    window: p.window,
    icpOnly: p.icpOnly,
    ...(p.competitorSlug ? { competitorSlug: p.competitorSlug } : {}),
    ...(p.categorySlug ? { categorySlug: p.categorySlug } : {}),
    ...(p.band ? { band: p.band } : {}),
    limit: RADAR_QUEUE_LIMIT,
  };
}

export function radarAccountInput(
  p: RadarParams,
  companyId: string,
): { companyId: string; window: RadarWindow } {
  return { companyId, window: p.window };
}

// The feed never filters by company: ?company=<id> opens the account sheet,
// whose timeline is that company's history.
export function radarFeedInput(p: RadarParams): {
  window: RadarWindow;
  icpOnly: boolean;
  filter: FeedFilter;
  competitorSlug?: string;
  categorySlug?: string;
  limit: number;
} {
  return {
    window: p.window,
    icpOnly: p.icpOnly,
    filter: p.feed,
    ...(p.competitorSlug ? { competitorSlug: p.competitorSlug } : {}),
    ...(p.categorySlug ? { categorySlug: p.categorySlug } : {}),
    limit: RADAR_FEED_PAGE_SIZE,
  };
}

export const RADAR_REPS_DEFAULT_INPUT = { status: "active" } as const;
export const RADAR_REP_EVENTS_INPUT = {
  limit: RADAR_REP_EVENTS_PAGE_SIZE,
} as const;

export function safeLinkedInHref(
  url: string | null | undefined,
): string | null {
  if (!url) return null;
  if (
    url.startsWith("https://www.linkedin.com/") ||
    url.startsWith("https://linkedin.com/")
  ) {
    return url;
  }
  return null;
}

export function barWidthPct(value: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return 0;
  if (value <= 0) return 0;
  return Math.max(2, Math.min(100, Math.round((value / max) * 100)));
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function repLabel(rep: {
  name: string;
  competitorName: string;
  roleLabel: string | null;
}): string {
  return rep.roleLabel
    ? `${rep.name}, ${rep.competitorName} ${rep.roleLabel}`
    : `${rep.name}, ${rep.competitorName}`;
}

export function personLabel(person: {
  name: string | null;
  title: string | null;
}): string {
  const trimmedName = person.name?.trim();
  const name =
    trimmedName && trimmedName.length > 0 ? trimmedName : "Unknown person";
  const title = person.title?.trim();
  return title ? `${name}, ${title}` : name;
}

// Short enough for a chip or a meta cluster: "2 h ago", "3 d ago".
export function formatUsd(n: number): string {
  return `$${n.toFixed(2)}`;
}
