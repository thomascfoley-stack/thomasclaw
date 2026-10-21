import "server-only";

import type { Prisma } from "~/generated/prisma/client";
import moment from "moment-timezone";
import {
  DIG_SKIP_REASON_LABELS,
  RADAR_TIER_RULES,
  RADAR_TIMING,
  actionLabel,
} from "~/server/radar/config";
import {
  CEO_LEAD_STATUSES,
  DIG_SKIP_REASONS,
  REACTION_TARGETS,
  REACTION_TYPES,
  type CeoLeadStatus,
} from "~/server/radar/types";
import { member } from "./query-helpers";

// A CEO lead as the queue row and the account sheet show it (docs/
// competitor-radar.md 4.8): who the competitor's CEO engaged with, where the
// dig stands, and when the lead expires.
export const leadSummarySelect = {
  id: true,
  status: true,
  companyId: true,
  firstSeenAt: true,
  statusChangedAt: true,
  expiresAt: true,
  ceoActedAt: true,
  repsChecked: true,
  digSkipReason: true,
  corroboratedAt: true,
  tierReason: true,
  corroboratingSignalIds: true,
  competitor: { select: { id: true, name: true, slug: true } },
  ceoRep: { select: { name: true, linkedinUrl: true, vanityUrl: true } },
  triggeringSignal: {
    select: {
      kind: true,
      reactionType: true,
      reactionTarget: true,
      actionUrl: true,
      postUrl: true,
      authorName: true,
      authorHeadline: true,
      authorLinkedinUrl: true,
      author: { select: { name: true, title: true, linkedinUrl: true } },
    },
  },
} satisfies Prisma.RadarCeoLeadSelect;

export type LeadSummaryRow = Prisma.RadarCeoLeadGetPayload<{
  select: typeof leadSummarySelect;
}>;

// Which lead speaks for an account when several competitors' CEOs engaged.
const LEAD_PRIORITY: Record<CeoLeadStatus, number> = {
  corroborated: 0,
  digging: 1,
  queued: 2,
  none_found: 3,
  expired: 4,
};

export function compareLeads(
  a: { status: CeoLeadStatus; ceoActedAt: Date },
  b: { status: CeoLeadStatus; ceoActedAt: Date },
): number {
  return (
    LEAD_PRIORITY[a.status] - LEAD_PRIORITY[b.status] ||
    b.ceoActedAt.getTime() - a.ceoActedAt.getTime()
  );
}

export function toLeadSummary(r: LeadSummaryRow) {
  const status = member(CEO_LEAD_STATUSES, r.status);
  if (!status) return null;
  const t = r.triggeringSignal;
  return {
    id: r.id,
    status,
    companyId: r.companyId,
    competitorName: r.competitor.name,
    competitorSlug: r.competitor.slug,
    ceo: {
      name: r.ceoRep.name,
      linkedinUrl: r.ceoRep.vanityUrl ?? r.ceoRep.linkedinUrl,
    },
    ceoAction: t
      ? {
          label: actionLabel(
            t.kind === "comment" ? "comment" : "reaction",
            member(REACTION_TYPES, t.reactionType),
            member(REACTION_TARGETS, t.reactionTarget),
          ),
          url: t.actionUrl,
          postUrl: t.postUrl,
        }
      : null,
    author: t
      ? {
          name: t.author?.name ?? t.authorName,
          title: t.author?.title ?? t.authorHeadline,
          linkedinUrl: t.author?.linkedinUrl ?? t.authorLinkedinUrl,
        }
      : null,
    ceoActedAt: r.ceoActedAt,
    firstSeenAt: r.firstSeenAt,
    statusChangedAt: r.statusChangedAt,
    expiresAt: r.expiresAt,
    repsChecked: r.repsChecked,
    skipReason: member(DIG_SKIP_REASONS, r.digSkipReason),
    tierReason: r.tierReason,
    corroboratedAt: r.corroboratedAt,
    corroboratingSignalIds: r.corroboratingSignalIds,
  };
}

export type LeadSummary = NonNullable<ReturnType<typeof toLeadSummary>>;

// The lead's status as the Slack share says it (the UI's lead-copy.ts has
// the same words).
export function leadStatusLine(
  lead: Pick<
    LeadSummary,
    "status" | "competitorName" | "skipReason" | "tierReason" | "expiresAt"
  >,
  windowDays: number,
): string {
  const expires = moment(lead.expiresAt)
    .tz(RADAR_TIMING.timeZone)
    .format("MMM D");
  switch (lead.status) {
    case "queued":
      return lead.skipReason
        ? DIG_SKIP_REASON_LABELS[lead.skipReason]
        : "Waiting for the next dig";
    case "digging":
      return `Checking ${lead.competitorName}'s reps for engagement here`;
    case "corroborated":
      return lead.tierReason ?? "Confirmed by another rep";
    case "none_found":
      return `No ${lead.competitorName} rep engagement in ${windowDays} days${
        lead.skipReason ? ` (${DIG_SKIP_REASON_LABELS[lead.skipReason]})` : ""
      }. Lead expires ${expires} (${RADAR_TIER_RULES.windowDays} days after the CEO's engagement).`;
    case "expired":
      return `Lead expired ${expires}.`;
  }
}
