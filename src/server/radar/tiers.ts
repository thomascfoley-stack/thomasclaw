import "server-only";

// Tier algorithm and escalation rule (docs/competitor-radar.md 4.6 and 4.7).
// Callers pass only READY signals of one company with firstSeenAt <= asOf,
// plus that company's CORROBORATED CEO leads (4.8). A CEO engagement by
// itself is tiered like any other signal; only a corroborated lead makes the
// company Super.
import type { Prisma } from "~/generated/prisma/client";
import { RADAR_TIER_RULES, TIER_RANK } from "./config";
import type { SignalStatus, Tier } from "./types";

export type TierSignal = {
  companyId: string;
  competitorId: string;
  competitorName: string;
  authorPersonId: string | null;
  authorIsIcpBuyer: boolean;
  actedAt: Date;
  // Optional guards: when present, anything but "ready" (and, for the
  // quality verdict, anything but "signal", 4.9) is ignored. Callers
  // normally load counted signals only (recomputeTiers).
  status?: SignalStatus;
  qualityVerdict?: string | null;
};

// A corroborated CEO lead of the company: a competitor's CEO and another rep
// of the same competitor both engaged with people there. Counts while the
// CEO's engagement is inside the tier window.
export type TierCeoLead = {
  competitorName: string;
  ceoActedAt: Date;
  reason: string;
};

export type CompanyTierResult = {
  tier: Tier;
  tierReason: string;
  signals30d: number;
  people30d: number;
  competitors30d: string[];
  icpBuyers30d: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_MS = RADAR_TIER_RULES.windowDays * DAY_MS;

export function tierWindowStart(asOf: Date): Date {
  return new Date(asOf.getTime() - WINDOW_MS);
}

// A CEO lead that can still make its company Super: inside its watch, and
// its CEO engagement inside the tier window (rows written before expiresAt
// was capped at ceoActedAt + 30 d can have a later expiresAt).
export function liveLeadWhere(now: Date) {
  return {
    expiresAt: { gt: now },
    ceoActedAt: { gt: tierWindowStart(now) },
  } satisfies Prisma.RadarCeoLeadWhereInput;
}

// (asOf - 30 d, asOf]: a signal exactly 30 days old is out.
export function inTierWindow(actedAt: Date, asOf: Date): boolean {
  const t = actedAt.getTime();
  return t > asOf.getTime() - WINDOW_MS && t <= asOf.getTime();
}

type CompetitorGroup = {
  id: string;
  name: string;
  signals: number;
  people: Set<string>;
};

function compareNames(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function computeCompanyTier(
  signals: readonly TierSignal[],
  asOf: Date,
  ceoLeads: readonly TierCeoLead[] = [],
): CompanyTierResult {
  const recent = signals.filter(
    (s) =>
      (s.status === undefined || s.status === "ready") &&
      (s.qualityVerdict === undefined || s.qualityVerdict === "signal") &&
      inTierWindow(s.actedAt, asOf),
  );
  const lead = ceoLeads
    .filter((l) => inTierWindow(l.ceoActedAt, asOf))
    .sort(
      (a, b) =>
        b.ceoActedAt.getTime() - a.ceoActedAt.getTime() ||
        compareNames(a.competitorName, b.competitorName),
    )[0];
  if (recent.length === 0 && !lead) {
    return {
      tier: "cooled",
      tierReason: "No competitor activity in 30 days",
      signals30d: 0,
      people30d: 0,
      competitors30d: [],
      icpBuyers30d: 0,
    };
  }

  const groups = new Map<string, CompetitorGroup>();
  for (const s of recent) {
    const g = groups.get(s.competitorId) ?? {
      id: s.competitorId,
      name: s.competitorName,
      signals: 0,
      people: new Set<string>(),
    };
    g.signals += 1;
    // Company-page posts have no person: they never count as people reached.
    if (s.authorPersonId) g.people.add(s.authorPersonId);
    groups.set(s.competitorId, g);
  }

  const competitors = [...groups.values()].sort(
    (a, b) => b.signals - a.signals || compareNames(a.name, b.name),
  );
  const best = [...competitors].sort(
    (a, b) =>
      b.people.size - a.people.size ||
      b.signals - a.signals ||
      compareNames(a.name, b.name),
  )[0];
  const multi = competitors.length >= RADAR_TIER_RULES.superMinCompetitors;
  const bestPeople = best?.people.size ?? 0;
  const tier: Tier =
    multi || lead
      ? "super"
      : bestPeople >= RADAR_TIER_RULES.hotMinPeoplePerCompetitor
        ? "hot"
        : "warm";

  const why: string[] = [];
  if (multi) why.push(`${competitors.length} competitors`);
  if (lead) why.push(lead.reason);
  if (why.length === 0 && best) {
    why.push(
      bestPeople === 0
        ? `${best.name} engaged with the company page`
        : `${best.name} reached ${bestPeople} ${bestPeople === 1 ? "person" : "people"}`,
    );
  }

  const people = new Set<string>();
  const buyers = new Set<string>();
  for (const s of recent) {
    if (!s.authorPersonId) continue;
    people.add(s.authorPersonId);
    if (s.authorIsIcpBuyer) buyers.add(s.authorPersonId);
  }

  return {
    tier,
    tierReason: why.join(" · "),
    signals30d: recent.length,
    people30d: people.size,
    competitors30d: [
      ...competitors.map((c) => c.name),
      // A lead whose own signals are outside the window still names its
      // competitor.
      ...(lead && !competitors.some((c) => c.name === lead.competitorName)
        ? [lead.competitorName]
        : []),
    ],
    icpBuyers30d: buyers.size,
  };
}

export function tierRank(t: Tier | null): number {
  return t == null ? -1 : TIER_RANK[t];
}

// Alerts fire on none -> Hot, none -> Super and Hot -> Super.
export function escalationTarget(
  tier: Tier | null,
  alertedTier: Tier | null,
): "hot" | "super" | null {
  if (tier !== "hot" && tier !== "super") return null;
  return tierRank(tier) > tierRank(alertedTier) ? tier : null;
}

// Reset after Cooled, or after a drop that outlived the alert's window.
export function alertedTierAfterRecompute(a: {
  tier: Tier;
  alertedTier: Tier | null;
  alertedAt: Date | null;
  asOf: Date;
}): Tier | null {
  if (a.tier === "cooled") return null;
  if (
    a.alertedTier != null &&
    tierRank(a.tier) < tierRank(a.alertedTier) &&
    a.alertedAt != null &&
    a.asOf.getTime() - a.alertedAt.getTime() > WINDOW_MS
  ) {
    return null;
  }
  return a.alertedTier;
}
