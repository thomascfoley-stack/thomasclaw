import "server-only";

import type { Prisma } from "~/generated/prisma/client";
import { TRACKED_ROLE_LABELS, actionLabel } from "~/server/radar/config";
import {
  ICP_BUYER_LEVELS,
  QUALITY_SOURCES,
  QUALITY_VERDICTS,
  REACTION_TARGETS,
  REACTION_TYPES,
  SIGNAL_KINDS,
  TRACKED_ROLES,
} from "~/server/radar/types";
import { clampFeedText, member } from "./query-helpers";

// One counted signal as the queue, the account sheet and the feed show it:
// who did what to whose post, with the judge's verdict. Only sanitised URL
// columns are returned, never raw item data.
export const signalLineSelect = {
  id: true,
  actedAt: true,
  actedAtExact: true,
  kind: true,
  reactionType: true,
  reactionTarget: true,
  actionUrl: true,
  postUrl: true,
  postText: true,
  commentText: true,
  firstSeenScanId: true,
  companyId: true,
  qualityVerdict: true,
  qualityReason: true,
  qualityStrength: true,
  qualitySource: true,
  authorType: true,
  authorPersonId: true,
  authorName: true,
  authorHeadline: true,
  authorLinkedinUrl: true,
  competitor: { select: { name: true, slug: true } },
  rep: {
    select: {
      id: true,
      name: true,
      role: true,
      isCeo: true,
      linkedinUrl: true,
      vanityUrl: true,
    },
  },
  author: {
    select: {
      id: true,
      name: true,
      title: true,
      headline: true,
      linkedinUrl: true,
      isIcpBuyer: true,
      icpLevel: true,
    },
  },
} satisfies Prisma.RadarSignalSelect;

export type SignalLineRow = Prisma.RadarSignalGetPayload<{
  select: typeof signalLineSelect;
}>;

export function strengthOf(n: number | null): 1 | 2 | 3 | null {
  return n === 1 ? 1 : n === 2 ? 2 : n === 3 ? 3 : null;
}

export function toSignalLine(r: SignalLineRow) {
  const kind = member(SIGNAL_KINDS, r.kind) ?? "reaction";
  const role = member(TRACKED_ROLES, r.rep.role);
  return {
    id: r.id,
    actedAt: r.actedAt,
    actedAtExact: r.actedAtExact,
    scanId: r.firstSeenScanId,
    companyId: r.companyId,
    kind,
    actionLabel: actionLabel(
      kind,
      member(REACTION_TYPES, r.reactionType),
      member(REACTION_TARGETS, r.reactionTarget),
    ),
    actionUrl: r.actionUrl,
    postUrl: r.postUrl,
    text: clampFeedText(r.commentText ?? r.postText),
    quality: {
      verdict: member(QUALITY_VERDICTS, r.qualityVerdict),
      reason: r.qualityReason,
      strength: strengthOf(r.qualityStrength),
      source: member(QUALITY_SOURCES, r.qualitySource),
    },
    rep: {
      id: r.rep.id,
      name: r.rep.name,
      roleLabel: role ? TRACKED_ROLE_LABELS[role] : null,
      isCeo: r.rep.isCeo,
      competitorName: r.competitor.name,
      competitorSlug: r.competitor.slug,
      linkedinUrl: r.rep.vanityUrl ?? r.rep.linkedinUrl,
    },
    person: {
      id: r.authorPersonId,
      name: r.author?.name ?? r.authorName,
      title: r.author?.title ?? r.author?.headline ?? r.authorHeadline,
      linkedinUrl: r.authorLinkedinUrl ?? r.author?.linkedinUrl ?? null,
      isIcpBuyer: r.author?.isIcpBuyer ?? false,
      icpLevel: member(ICP_BUYER_LEVELS, r.author?.icpLevel),
      isCompanyPage: r.authorType === "company",
    },
  };
}

export type SignalLine = ReturnType<typeof toSignalLine>;
