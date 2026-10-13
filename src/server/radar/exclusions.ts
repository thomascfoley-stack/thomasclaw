import "server-only";

// Signal status resolution (docs/competitor-radar.md section 4.2). The first
// matching rule wins; "excluded" is final for the row.
import { RADAR_SIGNAL_RULES } from "./config";
import {
  canonicalProfileUrl,
  isSafeLinkedinSlug,
  normalizeProfileUrl,
} from "./linkedin";
import type {
  AuthorRef,
  CompanyExclusion,
  EnrichStatus,
  ExcludedReason,
  SignalStatus,
} from "./types";

export type SignalStatusInput = {
  selfPost: boolean;
  // The rep acted before RadarRep.signalsFromAt (rejoined or moved
  // competitor): the activity belongs to another employer or role.
  actedBeforeRepJoined?: boolean;
  repCompetitorId: string;
  authorRepCompetitorId: string | null;
  authorType: "person" | "company";
  // Defaults to RADAR_SIGNAL_RULES.countCompanyPagePosts (false): only posts
  // written by a person count.
  countCompanyPagePosts?: boolean;
  person: {
    enrichStatus: EnrichStatus;
    isTechnical: boolean;
    headlineExcluded: boolean;
  } | null;
  company: {
    id: string;
    excludedAs: CompanyExclusion | null;
    competitorId: string | null;
  } | null;
};

type StatusResult = {
  status: SignalStatus;
  excludedReason: ExcludedReason | null;
};

const READY: StatusResult = { status: "ready", excludedReason: null };

function excluded(reason: ExcludedReason): StatusResult {
  return { status: "excluded", excludedReason: reason };
}

// Rules shared by company authors and enriched persons. Returns null when the
// company is a normal prospect.
function companyExclusion(
  company: NonNullable<SignalStatusInput["company"]>,
  repCompetitorId: string,
): StatusResult | null {
  switch (company.excludedAs) {
    case "competitor":
      return company.competitorId === repCompetitorId
        ? excluded("colleague")
        : excluded("author_at_competitor");
    case "self":
      return excluded("author_at_hydradb");
    case "investor":
      return excluded("non_technical_author");
    case null:
      return null;
  }
}

export function resolveSignalStatus(i: SignalStatusInput): StatusResult {
  if (i.actedBeforeRepJoined) return excluded("before_rep_joined");
  if (i.selfPost) return excluded("self_post");
  if (i.authorRepCompetitorId != null) {
    return i.authorRepCompetitorId === i.repCompetitorId
      ? excluded("colleague")
      : excluded("author_at_competitor");
  }

  if (i.authorType === "company") {
    const countPages =
      i.countCompanyPagePosts ?? RADAR_SIGNAL_RULES.countCompanyPagePosts;
    if (!countPages) return excluded("company_page_post");
    if (!i.company) return excluded("unresolved_company");
    return companyExclusion(i.company, i.repCompetitorId) ?? READY;
  }

  const person = i.person;
  if (!person) return excluded("unresolved_company");
  if (person.headlineExcluded) return excluded("non_technical_author");
  if (person.enrichStatus === "pending") {
    return { status: "pending_enrichment", excludedReason: null };
  }
  if (
    person.enrichStatus === "failed" ||
    person.enrichStatus === "not_found" ||
    person.enrichStatus === "no_company"
  ) {
    return excluded("unresolved_company");
  }
  if (!i.company) return excluded("unresolved_company");
  const byCompany = companyExclusion(i.company, i.repCompetitorId);
  if (byCompany) return byCompany;
  if (!person.isTechnical) return excluded("non_technical_author");
  return READY;
}

function authorProfileUrl(author: AuthorRef): string | null {
  if (author.type !== "person") return null;
  if (author.publicIdentifier && isSafeLinkedinSlug(author.publicIdentifier)) {
    return canonicalProfileUrl(author.publicIdentifier);
  }
  return normalizeProfileUrl(author.linkedinUrl);
}

// The author is the acting rep: same profile id, or the same canonical
// profile URL as the rep's vanity URL or the item's actor URL.
export function isSelfPost(a: {
  author: AuthorRef;
  rep: { linkedinProfileId: string | null; vanityUrl: string | null };
  actorVanityUrl: string | null;
}): boolean {
  if (a.author.type !== "person") return false;
  if (
    a.author.linkedinProfileId != null &&
    a.rep.linkedinProfileId != null &&
    a.author.linkedinProfileId === a.rep.linkedinProfileId
  ) {
    return true;
  }
  const url = authorProfileUrl(a.author);
  if (!url) return false;
  return (
    url === normalizeProfileUrl(a.rep.vanityUrl) ||
    url === normalizeProfileUrl(a.actorVanityUrl)
  );
}
