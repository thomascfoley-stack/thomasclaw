import "server-only";

// Normalized items -> radar_signal rows (docs/competitor-radar.md 3.11).
// Identity is (repId, kind, externalId); WP2 inserts these rows with
// createManyAndReturn({ skipDuplicates: true }).
import {
  canonicalProfileUrl,
  isSafeLinkedinSlug,
  normalizeProfileUrl,
} from "./linkedin";
import type {
  ExcludedReason,
  NormalizedActivity,
  PersonAuthorRef,
  ReactionTarget,
  ReactionType,
  SignalKind,
  SignalStatus,
} from "./types";

export type SignalRowContext = {
  scanId: string;
  runId: string;
  now: Date;
  isBaseline: boolean;
  rep: { id: string; competitorId: string; isCeo: boolean };
  authorPersonId: string | null;
  companyId: string | null;
  status: SignalStatus;
  excludedReason: ExcludedReason | null;
};

export type SignalRowInput = {
  repId: string;
  competitorId: string;
  kind: SignalKind;
  externalId: string;
  reactionType: ReactionType | null;
  reactionTarget: ReactionTarget | null;
  repIsCeo: boolean;
  postId: string | null;
  postUrl: string;
  actionUrl: string;
  postText: string | null;
  commentText: string | null;
  postedAt: Date | null;
  actedAt: Date;
  actedAtExact: boolean;
  isBaseline: boolean;
  authorType: "person" | "company";
  authorPersonId: string | null;
  authorName: string | null;
  authorHeadline: string | null;
  authorLinkedinUrl: string | null;
  companyId: string | null;
  status: SignalStatus;
  excludedReason: ExcludedReason | null;
  readyAt: Date | null;
  firstSeenScanId: string;
  firstSeenRunId: string;
  firstSeenAt: Date;
};

export function buildSignalRow(
  n: NormalizedActivity,
  c: SignalRowContext,
): SignalRowInput {
  const nowMs = c.now.getTime();
  const actedAt =
    n.actedAt && n.actedAt.getTime() < nowMs ? n.actedAt : new Date(nowMs);
  const author = n.author;
  const isCompany = author.type === "company";

  return {
    repId: c.rep.id,
    competitorId: c.rep.competitorId,
    kind: n.kind,
    externalId: n.externalId,
    reactionType: n.kind === "reaction" ? n.reactionType : null,
    reactionTarget: n.kind === "reaction" ? n.reactionTarget : null,
    // Snapshot at ingest: the CEO tier rule applies only while the rep was CEO.
    repIsCeo: c.rep.isCeo,
    postId: n.postId,
    postUrl: n.postUrl,
    actionUrl: n.actionUrl,
    postText: n.postText,
    commentText: n.kind === "comment" ? n.commentText : null,
    postedAt: n.postedAt,
    actedAt,
    actedAtExact: n.actedAt != null,
    isBaseline: c.isBaseline,
    authorType: isCompany ? "company" : "person",
    authorPersonId: isCompany ? null : c.authorPersonId,
    authorName: isCompany ? author.company.name : author.name,
    authorHeadline: isCompany ? null : author.headline,
    authorLinkedinUrl: isCompany
      ? author.company.linkedinUrl
      : author.linkedinUrl,
    companyId: c.companyId,
    status: c.status,
    excludedReason: c.status === "excluded" ? c.excludedReason : null,
    readyAt: c.status === "ready" ? new Date(nowMs) : null,
    firstSeenScanId: c.scanId,
    firstSeenRunId: c.runId,
    firstSeenAt: new Date(nowMs),
  };
}

export function personSeedFromAuthor(a: PersonAuthorRef): {
  personKey: string;
  linkedinProfileId: string | null;
  publicIdentifier: string | null;
  linkedinUrl: string | null;
  name: string | null;
  headline: string | null;
} {
  return {
    personKey: a.personKey,
    linkedinProfileId: a.linkedinProfileId,
    publicIdentifier: a.publicIdentifier,
    linkedinUrl: a.linkedinUrl,
    name: a.name,
    headline: a.headline,
  };
}

// The URL sent to the profile scraper: the canonical vanity URL when the slug
// is safe, else the normalized stored URL.
export function personEnrichUrl(p: {
  publicIdentifier: string | null;
  linkedinUrl: string | null;
}): string | null {
  if (p.publicIdentifier && isSafeLinkedinSlug(p.publicIdentifier)) {
    return canonicalProfileUrl(p.publicIdentifier);
  }
  return normalizeProfileUrl(p.linkedinUrl);
}
