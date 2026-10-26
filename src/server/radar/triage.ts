import moment from "moment-timezone";
import {
  ICP_FIT_THRESHOLD,
  RADAR_TIER_RULES,
  RADAR_TIMING,
  TIER_LABELS,
  TIER_RANK,
} from "./config";
import type {
  CeoLeadStatus,
  ReasonKey,
  SignalKind,
  Tier,
  TriageBand,
  TriageStatus,
} from "./types";

// Triage (docs/radar-redesign-plan.md 4): pure functions that turn one
// account's stored state into a band, the reason chips and a sort key.
// Tiers are unchanged inputs here; nothing computed in this file is stored
// or posted to Slack.

export type TriageCompany = {
  id: string;
  name: string;
  tier: Tier | null;
  tierReason: string | null;
  previousTier: Tier | null;
  tierChangedAt: Date | null;
  icpFit: number | null;
  hasIcpBuyer: boolean;
  competitors30d: string[];
  people30d: number;
  lastSignalAt: Date | null;
  // The category label of the most active competitor in the window (the
  // first of competitors30d), when it has one.
  topCompetitorCategory?: string | null;
};

export type TriageLead = {
  status: CeoLeadStatus;
  competitorName: string;
  ceoActedAt: Date;
  expiresAt: Date;
  repsChecked: number;
  tierReason: string | null;
};

// One counted signal of the account inside the window, newest first.
export type TriageSignal = {
  actedAt: Date;
  firstSeenScanId: string;
  kind: SignalKind;
  qualityStrength: number | null;
  qualityReason: string | null;
  competitorName: string;
  repName: string;
  authorName: string | null;
  authorTitle: string | null;
  authorIsIcpBuyer: boolean;
};

export type TriageState = {
  status: TriageStatus | null;
  snoozedUntil: Date | null;
  ownerEmail: string | null;
};

export type TriageLastAction = {
  summary: string;
  actorEmail: string;
  at: Date;
};

export type TriageInput = {
  company: TriageCompany;
  lead: TriageLead | null;
  signals: readonly TriageSignal[];
  latestScanId: string | null;
  windowStart: Date | null;
  // Team triage state and the last logged action (docs/radar-redesign-plan.md
  // 6.6); optional because the pure tier inputs do not need them.
  triage?: TriageState;
  lastAction?: TriageLastAction | null;
  now?: Date;
};

export function isSnoozed(t: TriageState | undefined, now: Date): boolean {
  return (
    t?.status === "snoozed" &&
    t.snoozedUntil !== null &&
    t.snoozedUntil.getTime() > now.getTime()
  );
}

function localPart(email: string): string {
  const at = email.indexOf("@");
  return at > 0 ? email.slice(0, at) : email;
}

export type ReasonChip = { key: ReasonKey; text: string };

const BAND_RANK: Record<TriageBand, number> = { act: 0, look: 1, watch: 2 };
const OPEN_LEAD_STATUSES: readonly CeoLeadStatus[] = [
  "queued",
  "digging",
  "none_found",
];

export function icpQualified(c: {
  icpFit: number | null;
  hasIcpBuyer: boolean;
}): boolean {
  return c.icpFit !== null ? c.icpFit >= ICP_FIT_THRESHOLD : c.hasIcpBuyer;
}

function maxStrength(signals: readonly TriageSignal[]): number {
  return signals.reduce((m, s) => Math.max(m, s.qualityStrength ?? 0), 0);
}

function fmtDay(d: Date): string {
  return moment(d).tz(RADAR_TIMING.timeZone).format("MMM D");
}

export function triageBand(i: TriageInput): TriageBand {
  const tier = i.company.tier;
  const icp = icpQualified(i.company);
  const strong = maxStrength(i.signals) >= 3;
  const confirmed = i.lead?.status === "corroborated";
  if (tier === "super" || confirmed) return "act";
  if (tier === "hot") return icp || strong ? "act" : "look";
  const comment = i.signals.some((s) => s.kind === "comment");
  const openLead =
    i.lead !== null && OPEN_LEAD_STATUSES.includes(i.lead.status);
  if (
    (tier === "warm" || tier === null) &&
    (icp || comment || strong || openLead)
  ) {
    return "look";
  }
  return "watch";
}

function inWindow(d: Date, start: Date | null): boolean {
  return start === null || d.getTime() > start.getTime();
}

export function newThisScan(
  signals: readonly TriageSignal[],
  latestScanId: string | null,
): number {
  if (!latestScanId) return 0;
  return signals.filter((s) => s.firstSeenScanId === latestScanId).length;
}

export function reasonChips(i: TriageInput): ReasonChip[] {
  const chips: ReasonChip[] = [];
  const c = i.company;
  const lead = i.lead;

  if (lead?.status === "corroborated") {
    chips.push({
      key: "ceo_confirmed",
      text:
        lead.tierReason ??
        `${lead.competitorName} CEO + another ${lead.competitorName} rep both engaged`,
    });
  } else if (lead && (lead.status === "queued" || lead.status === "digging")) {
    chips.push({
      key: "ceo_checking",
      text: `${lead.competitorName} CEO engaged ${fmtDay(lead.ceoActedAt)} · checking ${
        lead.repsChecked > 0 ? `${lead.repsChecked} reps` : "their reps"
      }`,
    });
  } else if (lead?.status === "none_found") {
    chips.push({
      key: "ceo_watch",
      text: `${lead.competitorName} CEO engaged ${fmtDay(lead.ceoActedAt)} · no rep yet, lead expires ${fmtDay(lead.expiresAt)}`,
    });
  }

  if (c.competitors30d.length >= RADAR_TIER_RULES.superMinCompetitors) {
    chips.push({
      key: "multi_competitor",
      text: `${c.competitors30d.length} competitors: ${c.competitors30d.join(", ")}`,
    });
  }

  if (
    c.tier &&
    c.previousTier &&
    c.tierChangedAt &&
    inWindow(c.tierChangedAt, i.windowStart) &&
    TIER_RANK[c.tier] > TIER_RANK[c.previousTier]
  ) {
    chips.push({
      key: "escalated",
      text: `${TIER_LABELS[c.previousTier]} → ${TIER_LABELS[c.tier]} ${fmtDay(c.tierChangedAt)}`,
    });
  }

  const buyer = i.signals.find((s) => s.authorIsIcpBuyer && s.authorName);
  if (buyer?.authorName) {
    chips.push({
      key: "icp_buyer",
      text: `ICP buyer: ${buyer.authorName}${buyer.authorTitle ? `, ${buyer.authorTitle}` : ""}`,
    });
  }

  if (c.icpFit !== null && c.icpFit >= ICP_FIT_THRESHOLD) {
    chips.push({ key: "icp_fit", text: `ICP fit ${c.icpFit}` });
  }

  const comment = i.signals.find((s) => s.kind === "comment");
  if (comment) {
    chips.push({
      key: "comment",
      text: `${comment.repName} (${comment.competitorName}) commented`,
    });
  }

  const strong = i.signals.find((s) => (s.qualityStrength ?? 0) >= 3);
  if (strong) {
    chips.push({
      key: "strong",
      text: `Strong: ${strong.qualityReason ?? "judged a strong signal"}`,
    });
  }

  const top = c.competitors30d[0];
  if (
    chips.length === 0 &&
    top &&
    c.people30d >= RADAR_TIER_RULES.hotMinPeoplePerCompetitor
  ) {
    chips.push({
      key: "reach",
      text: `${top} reached ${c.people30d} people`,
    });
  }

  if (top && c.topCompetitorCategory) {
    chips.push({
      key: "category",
      text: `${c.topCompetitorCategory}: ${top}`,
    });
  }

  const fresh = newThisScan(i.signals, i.latestScanId);
  if (fresh > 0) {
    chips.push({ key: "new", text: `${fresh} new this scan` });
  }

  const now = i.now ?? new Date();
  if (isSnoozed(i.triage, now) && i.triage?.snoozedUntil) {
    chips.push({
      key: "touched",
      text: `Snoozed until ${fmtDay(i.triage.snoozedUntil)}`,
    });
  } else if (i.triage?.ownerEmail) {
    chips.push({
      key: "touched",
      text: `Owner: ${localPart(i.triage.ownerEmail)}`,
    });
  } else if (i.lastAction) {
    chips.push({
      key: "touched",
      text: `${localPart(i.lastAction.actorEmail)}: ${i.lastAction.summary} · ${fmtDay(i.lastAction.at)}`,
    });
  }

  return chips;
}

export type QueueSortKey = {
  band: TriageBand;
  snoozed: boolean;
  newInWindow: number;
  people30d: number;
  icpQualified: boolean;
  lastSignalAt: Date | null;
  name: string;
};

// Band, snoozed last within it, then what is new, then reach, then fit,
// then recency, then name.
export function compareQueueRows(a: QueueSortKey, b: QueueSortKey): number {
  return (
    BAND_RANK[a.band] - BAND_RANK[b.band] ||
    Number(a.snoozed) - Number(b.snoozed) ||
    b.newInWindow - a.newInWindow ||
    b.people30d - a.people30d ||
    Number(b.icpQualified) - Number(a.icpQualified) ||
    (b.lastSignalAt?.getTime() ?? 0) - (a.lastSignalAt?.getTime() ?? 0) ||
    a.name.localeCompare(b.name)
  );
}
