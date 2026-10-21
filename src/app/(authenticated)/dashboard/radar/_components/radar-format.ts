import {
  RADAR_DEFAULT_WINDOW,
  RADAR_WINDOW_LABELS,
} from "~/server/radar/config";
import {
  FEED_FILTERS,
  RADAR_WINDOWS,
  type FeedFilter,
  type RadarWindow,
} from "~/server/radar/types";

export const RADAR_VIEWS = ["accounts", "reps", "settings"] as const;
export type RadarView = (typeof RADAR_VIEWS)[number];

export type RadarParams = {
  view: RadarView;
  window: RadarWindow;
  icpOnly: boolean;
  companyId: string | null;
  // Signal feed filter (docs/competitor-radar.md 4.9).
  feed: FeedFilter;
};

export const RADAR_FEED_PAGE_SIZE = 50;
export const RADAR_REP_EVENTS_PAGE_SIZE = 20;
export const RADAR_FEED_ANCHOR_ID = "radar-feed";

const COMPANY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function isOneOf<T extends string>(
  values: readonly T[],
  value: string | null | undefined,
): value is T {
  return (
    value !== null && value !== undefined && values.some((v) => v === value)
  );
}

export function parseRadarView(value: string | null | undefined): RadarView {
  return isOneOf(RADAR_VIEWS, value) ? value : "accounts";
}

export function parseRadarWindow(
  value: string | null | undefined,
): RadarWindow {
  return isOneOf(RADAR_WINDOWS, value) ? value : RADAR_DEFAULT_WINDOW;
}

export function parseFeedFilter(value: string | null | undefined): FeedFilter {
  return isOneOf(FEED_FILTERS, value) ? value : "signals";
}

export function parseRadarParams(
  get: (key: string) => string | null | undefined,
): RadarParams {
  const company = get("company");
  return {
    view: parseRadarView(get("view")),
    window: parseRadarWindow(get("window")),
    icpOnly: get("icp") === "1",
    companyId: company && COMPANY_ID_PATTERN.test(company) ? company : null,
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
  if (p.view !== "accounts") q.set("view", p.view);
  if (p.window !== RADAR_DEFAULT_WINDOW) q.set("window", p.window);
  if (p.icpOnly) q.set("icp", "1");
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

export function radarFeedInput(p: RadarParams): {
  window: RadarWindow;
  icpOnly: boolean;
  filter: FeedFilter;
  companyId?: string;
  limit: number;
} {
  return {
    window: p.window,
    icpOnly: p.icpOnly,
    filter: p.feed,
    ...(p.companyId ? { companyId: p.companyId } : {}),
    limit: RADAR_FEED_PAGE_SIZE,
  };
}

export const RADAR_REPS_DEFAULT_INPUT = { status: "active" } as const;
export const RADAR_REP_EVENTS_INPUT = {
  limit: RADAR_REP_EVENTS_PAGE_SIZE,
} as const;
export const RADAR_CEO_LEADS_LIMIT = 20;

// Same window and ICP filters as the tiles, so the CEO leads agree with them.
export function radarCeoLeadsInput(p: RadarParams): {
  window: RadarWindow;
  icpOnly: boolean;
  limit: number;
} {
  return {
    window: p.window,
    icpOnly: p.icpOnly,
    limit: RADAR_CEO_LEADS_LIMIT,
  };
}

export function buildTakeaway(a: {
  window: RadarWindow;
  tiers: { super: number; hot: number; warm: number };
}): string {
  const { lead } = RADAR_WINDOW_LABELS[a.window];
  const { super: superCount, hot, warm } = a.tiers;
  if (superCount + hot > 0) {
    return `${lead}, ${superCount} super and ${hot} hot accounts showed competitor rep activity. Chase those first.`;
  }
  if (warm > 0) {
    return `${lead}, no super or hot accounts. ${warm} warm ${
      warm === 1 ? "account" : "accounts"
    } to watch.`;
  }
  return `${lead}, no competitor activity on tracked accounts.`;
}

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

export function formatUsd(n: number): string {
  return `$${n.toFixed(2)}`;
}
