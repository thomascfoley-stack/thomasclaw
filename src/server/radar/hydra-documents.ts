import type { Prisma } from "~/generated/prisma/client";
import type { HydraTextDocument } from "~/server/clients/hydradb";
import {
  emailPayloadSchema,
  linkedinTouchPayloadSchema,
  notePayloadSchema,
  slackSharePayloadSchema,
} from "./action-payloads";
import {
  ACCOUNT_MARK_LABELS,
  ACCOUNT_MARKS,
  ACTION_KIND_LABELS,
  actionLabel,
  CEO_LEAD_STATUS_LABELS,
  EXCLUDED_REASON_LABELS,
  ICP_LEVEL_LABELS,
  LINKEDIN_TOUCH_LABELS,
  REP_EVENT_LABELS,
  REP_STATUS_LABELS,
  TIER_LABELS,
  TRACKED_ROLE_LABELS,
} from "./config";
import {
  ACTION_KINDS,
  CEO_LEAD_STATUSES,
  EXCLUDED_REASONS,
  ICP_BUYER_LEVELS,
  LINKEDIN_TOUCHES,
  REACTION_TARGETS,
  REACTION_TYPES,
  REP_EVENT_TYPES,
  REP_STATUSES,
  SIGNAL_KINDS,
  TIERS,
  TRACKED_ROLES,
} from "./types";

// How each radar_* row reads once it is in HydraDB (docs/competitor-radar.md
// 10): one knowledge document per row, id "radar_<table>_<id>" so a
// re-sync replaces it in place, plain prose so hybrid search and the entity
// graph (rep -> competitor, person -> company, action -> account) work on it,
// and a few short metadata tags for exact filters. Pure: no DB, no env.

export const RADAR_HYDRA_ENTITIES = [
  "competitor",
  "rep",
  "rep_event",
  "person",
  "company",
  "signal",
  "ceo_lead",
  "action",
  "scan",
] as const;
export type RadarHydraEntity = (typeof RADAR_HYDRA_ENTITIES)[number];

export function radarHydraId(entity: RadarHydraEntity, id: string): string {
  return `radar_${entity}_${id}`;
}

// Names the renderers need from other tables, loaded once per batch.
export type RadarLookup = {
  competitorName: (id: string | null | undefined) => string | null;
  repName: (id: string | null | undefined) => string | null;
  companyName: (id: string | null | undefined) => string | null;
  personName: (id: string | null | undefined) => string | null;
};

function member<T extends string>(
  values: readonly T[],
  v: string | null | undefined,
): T | null {
  if (v === null || v === undefined) return null;
  return values.find((x) => x === v) ?? null;
}

function day(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

function lines(parts: Array<string | null | undefined | false>): string {
  return parts.filter((p): p is string => typeof p === "string" && p.length > 0).join("\n");
}

function tags(
  entity: RadarHydraEntity,
  extra: Record<string, string | null | undefined>,
): Record<string, string> {
  const out: Record<string, string> = { entity };
  for (const [k, v] of Object.entries(extra)) {
    if (v) out[k] = v.slice(0, 120);
  }
  return out;
}

const TEXT_MAX = 4000;

function clamp(s: string | null | undefined, max = TEXT_MAX): string | null {
  if (!s) return null;
  const t = s.trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export type CompetitorRow = Prisma.RadarCompetitorGetPayload<{
  select: {
    id: true;
    name: true;
    slug: true;
    linkedinUrl: true;
    aliases: true;
    active: true;
    notes: true;
    updatedAt: true;
  };
}>;

// categories: the competitor's category labels ("Memory Company", "Graph
// Database"), so "which graph database competitors are active at Acme" is
// answerable from the text and the categories tag.
export function competitorDocument(
  r: CompetitorRow,
  categories: readonly string[] = [],
): HydraTextDocument {
  return {
    id: radarHydraId("competitor", r.id),
    type: "radar_competitor",
    title: `Competitor: ${r.name}`,
    url: r.linkedinUrl,
    timestamp: r.updatedAt.toISOString(),
    text: lines([
      `${r.name} is a competitor HydraDB's Competitor Deal Radar tracks${r.active ? "" : " (paused: not scanned)"}.`,
      categories.length > 0 ? `Category: ${categories.join(", ")}.` : null,
      r.aliases.length > 0 ? `Also known as: ${r.aliases.join(", ")}.` : null,
      r.notes ? `Notes: ${r.notes}` : null,
      `LinkedIn: ${r.linkedinUrl}`,
    ]),
    additionalMetadata: tags("competitor", {
      competitor: r.name,
      slug: r.slug,
      categories: categories.length > 0 ? categories.join(", ") : null,
    }),
  };
}

export type RepRow = Prisma.RadarRepGetPayload<{
  select: {
    id: true;
    competitorId: true;
    linkedinUrl: true;
    name: true;
    title: true;
    role: true;
    isCeo: true;
    status: true;
    statusChangedAt: true;
    pinned: true;
    location: true;
    firstSeenAt: true;
    departedAt: true;
    departedToCompany: true;
    lastSignalAt: true;
    addedByEmail: true;
    updatedAt: true;
  };
}>;

export function repDocument(r: RepRow, lookup: RadarLookup): HydraTextDocument {
  const competitor = lookup.competitorName(r.competitorId) ?? "a competitor";
  const role = member(TRACKED_ROLES, r.role);
  const status = member(REP_STATUSES, r.status);
  return {
    id: radarHydraId("rep", r.id),
    type: "radar_rep",
    title: `${r.name} (${competitor}${role ? `, ${TRACKED_ROLE_LABELS[role]}` : ""})`,
    url: r.linkedinUrl,
    timestamp: r.updatedAt.toISOString(),
    text: lines([
      `${r.name} is a ${r.isCeo ? "CEO/founder" : role ? TRACKED_ROLE_LABELS[role] : "sales rep"} at ${competitor}${r.title ? `, title "${r.title}"` : ""}.`,
      r.location ? `Location: ${r.location}.` : null,
      `Radar status: ${status ? REP_STATUS_LABELS[status] : r.status} since ${day(r.statusChangedAt)}${r.pinned ? " (pinned by the team)" : ""}.`,
      r.departedAt
        ? `Departed ${day(r.departedAt)}${r.departedToCompany ? ` to ${r.departedToCompany}` : ""}.`
        : null,
      `Tracked since ${day(r.firstSeenAt)}${r.addedByEmail ? `, added by ${r.addedByEmail}` : ""}.`,
      r.lastSignalAt ? `Last LinkedIn engagement seen ${day(r.lastSignalAt)}.` : null,
      `LinkedIn: ${r.linkedinUrl}`,
    ]),
    additionalMetadata: tags("rep", {
      competitor,
      role: r.role,
      status: r.status,
      ceo: r.isCeo ? "true" : null,
    }),
  };
}

export type RepEventRow = Prisma.RadarRepEventGetPayload<{
  select: {
    id: true;
    repId: true;
    competitorId: true;
    type: true;
    fromValue: true;
    toValue: true;
    at: true;
    source: true;
    actorEmail: true;
    createdAt: true;
  };
}>;

export function repEventDocument(
  r: RepEventRow,
  lookup: RadarLookup,
): HydraTextDocument {
  const rep = lookup.repName(r.repId) ?? "A rep";
  const competitor = lookup.competitorName(r.competitorId);
  const type = member(REP_EVENT_TYPES, r.type);
  const label = type ? REP_EVENT_LABELS[type] : r.type;
  return {
    id: radarHydraId("rep_event", r.id),
    type: "radar_rep_event",
    title: `${rep}: ${label} (${day(r.at)})`,
    timestamp: r.createdAt.toISOString(),
    text: lines([
      `${rep}${competitor ? ` (${competitor})` : ""}: ${label} on ${day(r.at)}.`,
      r.fromValue || r.toValue
        ? `Changed from ${r.fromValue ?? "nothing"} to ${r.toValue ?? "nothing"}.`
        : null,
      r.source === "manual"
        ? `Done by hand${r.actorEmail ? ` by ${r.actorEmail}` : ""}.`
        : "Found by the roster refresh.",
    ]),
    additionalMetadata: tags("rep_event", {
      competitor,
      type: r.type,
      rep,
    }),
  };
}

export type PersonRow = Prisma.RadarPersonGetPayload<{
  select: {
    id: true;
    name: true;
    headline: true;
    title: true;
    companyId: true;
    companyName: true;
    location: true;
    linkedinUrl: true;
    pastCompanies: true;
    isUsLocation: true;
    isTechnical: true;
    personaReason: true;
    isIcpBuyer: true;
    icpLevel: true;
    updatedAt: true;
  };
}>;

export function personDocument(
  r: PersonRow,
  lookup: RadarLookup,
): HydraTextDocument {
  const name = r.name ?? "Unknown person";
  const company = lookup.companyName(r.companyId) ?? r.companyName;
  const level = member(ICP_BUYER_LEVELS, r.icpLevel);
  return {
    id: radarHydraId("person", r.id),
    type: "radar_person",
    title: `${name}${company ? ` at ${company}` : ""}`,
    url: r.linkedinUrl ?? undefined,
    timestamp: r.updatedAt.toISOString(),
    text: lines([
      `${name}${r.title ? `, ${r.title}` : ""}${company ? ` at ${company}` : ""}: a LinkedIn author whose posts competitor reps engaged with.`,
      r.headline ? `Headline: ${r.headline}` : null,
      r.location ? `Location: ${r.location}${r.isUsLocation ? " (US)" : ""}.` : null,
      `${r.isTechnical ? "Technical persona" : "Not a technical persona"}${r.personaReason ? ` (${r.personaReason})` : ""}.`,
      r.isIcpBuyer
        ? `ICP buyer${level ? `: ${ICP_LEVEL_LABELS[level]}` : ""}.`
        : null,
      r.pastCompanies.length > 0
        ? `Past companies: ${r.pastCompanies.join(", ")}.`
        : null,
      r.linkedinUrl ? `LinkedIn: ${r.linkedinUrl}` : null,
    ]),
    additionalMetadata: tags("person", {
      company,
      icp: r.isIcpBuyer ? "true" : null,
      technical: r.isTechnical ? "true" : null,
    }),
  };
}

export type CompanyRow = Prisma.RadarCompanyGetPayload<{
  select: {
    id: true;
    name: true;
    linkedinUrl: true;
    domain: true;
    excludedAs: true;
    competitorId: true;
    icpFit: true;
    icpFitSource: true;
    tier: true;
    previousTier: true;
    tierReason: true;
    tierChangedAt: true;
    competitors30d: true;
    people30d: true;
    signals30d: true;
    icpBuyers30d: true;
    hasIcpBuyer: true;
    firstSignalAt: true;
    lastSignalAt: true;
    triageStatus: true;
    snoozedUntil: true;
    ownerEmail: true;
    markedAs: true;
    markedAt: true;
    markedByEmail: true;
    markNote: true;
    updatedAt: true;
  };
}>;

function markLabel(mark: string): string {
  const m = member(ACCOUNT_MARKS, mark);
  return m ? ACCOUNT_MARK_LABELS[m].label : mark;
}

export function companyDocument(r: CompanyRow): HydraTextDocument {
  const tier = member(TIERS, r.tier);
  const previous = member(TIERS, r.previousTier);
  const excluded =
    r.excludedAs === "competitor"
      ? "This is a competitor, not an account."
      : r.excludedAs === "self"
        ? "This is HydraDB itself."
        : r.excludedAs
          ? `Excluded from accounts as ${r.excludedAs}.`
          : null;
  return {
    id: radarHydraId("company", r.id),
    type: "radar_company",
    title: `Account: ${r.name}${tier ? ` (${TIER_LABELS[tier]})` : ""}`,
    url: r.linkedinUrl ?? undefined,
    timestamp: r.updatedAt.toISOString(),
    text: lines([
      `${r.name} is ${excluded ? "a company" : "an account"} in HydraDB's Competitor Deal Radar${r.domain ? ` (${r.domain})` : ""}.`,
      excluded,
      tier
        ? `Tier: ${TIER_LABELS[tier]}${r.tierReason ? ` - ${r.tierReason}` : ""}${previous && previous !== tier && r.tierChangedAt ? ` (was ${TIER_LABELS[previous]} until ${day(r.tierChangedAt)})` : ""}.`
        : null,
      r.competitors30d.length > 0
        ? `Competitors engaged here in the last 30 days: ${r.competitors30d.join(", ")} (${r.signals30d} signals on ${r.people30d} people, ${r.icpBuyers30d} ICP buyers).`
        : null,
      r.hasIcpBuyer ? "An ICP buyer at this company has been engaged." : null,
      r.icpFit !== null
        ? `ICP fit ${r.icpFit}/100${r.icpFitSource ? ` (${r.icpFitSource})` : ""}.`
        : null,
      r.firstSignalAt
        ? `Signals from ${day(r.firstSignalAt)} to ${day(r.lastSignalAt) ?? day(r.firstSignalAt)}.`
        : null,
      r.triageStatus === "snoozed"
        ? `Triage: snoozed until ${day(r.snoozedUntil)}.`
        : r.triageStatus === "done"
          ? "Triage: marked done."
          : null,
      r.ownerEmail ? `Owner: ${r.ownerEmail}.` : null,
      r.markedAs
        ? `Marked ${markLabel(r.markedAs)}${r.markedByEmail ? ` by ${r.markedByEmail}` : ""}${r.markedAt ? ` on ${day(r.markedAt)}` : ""}${r.markNote ? `: ${r.markNote}` : ""}. Hidden from the queue and Slack; the team already handled it.`
        : null,
    ]),
    additionalMetadata: tags("company", {
      company: r.name,
      tier: r.tier,
      triage: r.triageStatus,
      owner: r.ownerEmail,
      excluded: r.excludedAs,
    }),
  };
}

export type SignalRow = Prisma.RadarSignalGetPayload<{
  select: {
    id: true;
    repId: true;
    competitorId: true;
    kind: true;
    reactionType: true;
    reactionTarget: true;
    repIsCeo: true;
    postUrl: true;
    postText: true;
    commentText: true;
    postedAt: true;
    actedAt: true;
    isBaseline: true;
    authorType: true;
    authorPersonId: true;
    authorName: true;
    authorHeadline: true;
    companyId: true;
    status: true;
    excludedReason: true;
    qualityVerdict: true;
    qualityReason: true;
    qualityStrength: true;
    updatedAt: true;
  };
}>;

export function signalDocument(
  r: SignalRow,
  lookup: RadarLookup,
): HydraTextDocument {
  const rep = lookup.repName(r.repId) ?? "A competitor rep";
  const competitor = lookup.competitorName(r.competitorId) ?? "a competitor";
  const author =
    lookup.personName(r.authorPersonId) ?? r.authorName ?? "someone";
  const company = lookup.companyName(r.companyId);
  const kind = member(SIGNAL_KINDS, r.kind) ?? "reaction";
  // "commented on" / "liked" / "celebrated" ..., and what was reacted to.
  const verb =
    kind === "comment"
      ? "commented on"
      : actionLabel(kind, member(REACTION_TYPES, r.reactionType), "post")
          .toLowerCase();
  const target =
    kind === "reaction" && member(REACTION_TARGETS, r.reactionTarget) === "comment"
      ? "a comment on a LinkedIn post"
      : "a LinkedIn post";
  const reason = member(EXCLUDED_REASONS, r.excludedReason);
  const verdict =
    r.status === "excluded"
      ? `Not counted: ${reason ? EXCLUDED_REASON_LABELS[reason] : (r.excludedReason ?? "excluded")}${r.qualityReason ? ` (${r.qualityReason})` : ""}.`
      : r.qualityVerdict === "signal"
        ? `Counted as a buying signal${r.qualityStrength ? `, strength ${r.qualityStrength}/3` : ""}${r.qualityReason ? `: ${r.qualityReason}` : ""}.`
        : r.status === "ready"
          ? "Judge has not decided yet."
          : "Author still being resolved.";
  return {
    id: radarHydraId("signal", r.id),
    type: "radar_signal",
    title: `${rep} (${competitor}) ${verb} ${author}'s post${company ? ` at ${company}` : ""}`,
    url: r.postUrl,
    timestamp: r.updatedAt.toISOString(),
    text: lines([
      `${rep}${r.repIsCeo ? ", CEO" : ""} of ${competitor} ${verb} ${target} by ${author}${company ? ` at ${company}` : ""} on ${day(r.actedAt)}${r.isBaseline ? " (baseline load)" : ""}.`,
      r.authorHeadline ? `Author headline: ${r.authorHeadline}` : null,
      r.postText ? `Post${r.postedAt ? ` (${day(r.postedAt)})` : ""}: ${clamp(r.postText)}` : null,
      r.commentText ? `${rep}'s comment: ${clamp(r.commentText)}` : null,
      verdict,
      `Post: ${r.postUrl}`,
    ]),
    additionalMetadata: tags("signal", {
      competitor,
      company,
      kind: r.kind,
      status: r.status,
      verdict: r.qualityVerdict,
      day: day(r.actedAt),
    }),
  };
}

export type CeoLeadRow = Prisma.RadarCeoLeadGetPayload<{
  select: {
    id: true;
    competitorId: true;
    companyId: true;
    ceoRepId: true;
    ceoActedAt: true;
    status: true;
    statusChangedAt: true;
    firstSeenAt: true;
    expiresAt: true;
    digAttempts: true;
    digSkipReason: true;
    repsChecked: true;
    corroboratingSignalIds: true;
    corroboratedAt: true;
    tierReason: true;
    updatedAt: true;
  };
}>;

export function ceoLeadDocument(
  r: CeoLeadRow,
  lookup: RadarLookup,
): HydraTextDocument {
  const competitor = lookup.competitorName(r.competitorId) ?? "A competitor";
  const company = lookup.companyName(r.companyId) ?? "an account";
  const ceo = lookup.repName(r.ceoRepId);
  const status = member(CEO_LEAD_STATUSES, r.status);
  return {
    id: radarHydraId("ceo_lead", r.id),
    type: "radar_ceo_lead",
    title: `CEO lead: ${competitor} at ${company} (${status ? CEO_LEAD_STATUS_LABELS[status] : r.status})`,
    timestamp: r.updatedAt.toISOString(),
    text: lines([
      `${competitor}'s CEO${ceo ? ` ${ceo}` : ""} engaged with someone at ${company} on ${day(r.ceoActedAt)}, opening a CEO lead on ${day(r.firstSeenAt)}.`,
      `Status: ${status ? CEO_LEAD_STATUS_LABELS[status] : r.status} since ${day(r.statusChangedAt)}; watched until ${day(r.expiresAt)}.`,
      r.corroboratedAt
        ? `Corroborated on ${day(r.corroboratedAt)} by ${r.corroboratingSignalIds.length} other engagement(s)${r.tierReason ? `: ${r.tierReason}` : ""}.`
        : r.tierReason,
      r.repsChecked > 0 ? `${r.repsChecked} non-CEO rep(s) checked.` : null,
      r.digAttempts > 0 ? `Dug ${r.digAttempts} time(s).` : null,
      r.digSkipReason ? `Dig skipped: ${r.digSkipReason}.` : null,
    ]),
    additionalMetadata: tags("ceo_lead", {
      competitor,
      company,
      status: r.status,
    }),
  };
}

export type ActionRowForHydra = Prisma.RadarActionGetPayload<{
  select: {
    id: true;
    companyId: true;
    personId: true;
    kind: true;
    status: true;
    payload: true;
    summary: true;
    actorEmail: true;
    createdAt: true;
    sentAt: true;
    error: true;
    updatedAt: true;
  };
}>;

function actionBody(kind: string, payload: Prisma.JsonValue): string | null {
  switch (kind) {
    case "note": {
      const p = notePayloadSchema.safeParse(payload);
      return p.success ? clamp(p.data.text) : null;
    }
    case "email_draft":
    case "email_send": {
      const p = emailPayloadSchema.safeParse(payload);
      if (!p.success) return null;
      return lines([
        p.data.to ? `To: ${p.data.to}` : null,
        `Subject: ${p.data.subject}`,
        clamp(p.data.body),
        p.data.rationale ? `Why: ${clamp(p.data.rationale, 600)}` : null,
      ]);
    }
    case "linkedin_touch": {
      const p = linkedinTouchPayloadSchema.safeParse(payload);
      if (!p.success) return null;
      const touch = member(LINKEDIN_TOUCHES, p.data.touch);
      return lines([
        `${touch ? LINKEDIN_TOUCH_LABELS[touch] : "LinkedIn touch"}${p.data.personName ? ` to ${p.data.personName}` : ""}${p.data.url ? ` (${p.data.url})` : ""}`,
        clamp(p.data.text),
      ]);
    }
    case "slack_share":
    case "brief_share": {
      const p = slackSharePayloadSchema.safeParse(payload);
      return p.success
        ? `Posted to ${p.data.channelLabel}: ${clamp(p.data.message.fallbackText, 1000)}`
        : null;
    }
    default:
      return null;
  }
}

export function actionDocument(
  r: ActionRowForHydra,
  lookup: RadarLookup,
): HydraTextDocument {
  const company = lookup.companyName(r.companyId);
  const person = lookup.personName(r.personId);
  const kind = member(ACTION_KINDS, r.kind);
  const label = kind ? ACTION_KIND_LABELS[kind] : r.kind;
  return {
    id: radarHydraId("action", r.id),
    type: "radar_action",
    title: `${label}${company ? ` for ${company}` : ""}: ${r.summary}`,
    timestamp: r.updatedAt.toISOString(),
    text: lines([
      `${r.actorEmail} ${describeStatus(r.status)} ${label.toLowerCase()}${company ? ` for the account ${company}` : ""}${person ? ` about ${person}` : ""} on ${day(r.sentAt ?? r.createdAt)}.`,
      `Summary: ${r.summary}`,
      actionBody(r.kind, r.payload),
      r.error ? `Error: ${r.error}` : null,
    ]),
    additionalMetadata: tags("action", {
      company,
      kind: r.kind,
      status: r.status,
      actor: r.actorEmail,
    }),
  };
}

function describeStatus(status: string): string {
  switch (status) {
    case "draft":
      return "has a pending";
    case "approved":
      return "approved a";
    case "sending":
      return "is sending a";
    case "sent":
      return "sent a";
    case "failed":
      return "failed to send a";
    case "unknown":
      return "may have sent a";
    case "cancelled":
      return "cancelled a";
    case "done_manually":
      return "recorded a";
    default:
      return "has a";
  }
}

export type ScanRow = Prisma.RadarScanGetPayload<{
  select: {
    id: true;
    kind: true;
    trigger: true;
    status: true;
    requestedBy: true;
    startedAt: true;
    completedAt: true;
    repsPlanned: true;
    itemsFetched: true;
    signalsInserted: true;
    signalsReady: true;
    signalsExcluded: true;
    signalsPublished: true;
    escalations: true;
    repsJoined: true;
    repsDeparted: true;
    repsOutOfScope: true;
    digsStarted: true;
    costUsd: true;
    error: true;
    updatedAt: true;
  };
}>;

export function scanDocument(r: ScanRow): HydraTextDocument {
  const what = r.kind === "roster" ? "roster refresh" : "activity scan";
  return {
    id: radarHydraId("scan", r.id),
    type: "radar_scan",
    title: `Radar ${what} on ${day(r.startedAt)} (${r.status})`,
    timestamp: r.updatedAt.toISOString(),
    text: lines([
      `Radar ${what} started ${day(r.startedAt)} by ${r.trigger}${r.requestedBy ? ` (${r.requestedBy})` : ""}: ${r.status}${r.completedAt ? `, finished ${day(r.completedAt)}` : ""}.`,
      r.kind === "roster"
        ? `${r.repsJoined} reps joined, ${r.repsDeparted} departed, ${r.repsOutOfScope} out of scope.`
        : `${r.repsPlanned} reps scanned, ${r.itemsFetched} items fetched, ${r.signalsInserted} new signals (${r.signalsReady} ready, ${r.signalsExcluded} excluded), ${r.signalsPublished} posted to Slack, ${r.escalations} escalations, ${r.digsStarted} CEO lead digs.`,
      `Cost: $${r.costUsd.toFixed(2)}.`,
      r.error ? `Error: ${r.error}` : null,
    ]),
    additionalMetadata: tags("scan", {
      kind: r.kind,
      status: r.status,
      day: day(r.startedAt),
    }),
  };
}
