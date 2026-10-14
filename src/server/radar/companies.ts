import "server-only";

// Company identity and classification (docs/competitor-radar.md section 4.2).
import { RADAR_INVESTOR_COMPANIES, RADAR_SELF_COMPANY } from "./config";
import {
  canonicalCompanyUrl,
  clampText,
  companySlugFromUrl,
  isLinkedinSearchUrl,
  isSafeLinkedinSlug,
  normalizeCompanyName,
} from "./linkedin";
import type { CompanyExclusion, CompanyRef } from "./types";

export type CompetitorMatcher = {
  id: string;
  slug: string;
  name: string;
  universalName: string;
  linkedinCompanyId: string | null;
  aliases: readonly string[];
};

const COMPANY_ID = /^[A-Za-z0-9_-]{1,64}$/;
const NUMERIC_SLUG = /^\d{1,20}$/;

function lower(s: string | null): string | null {
  return s ? s.toLowerCase() : null;
}

// "un:<universalName>" | "id:<linkedinCompanyId>" | "name:<normalized>" | null.
export function companyRefKey(ref: CompanyRef): string | null {
  const un = lower(ref.universalName);
  if (un) return `un:${un}`;
  if (ref.linkedinCompanyId) return `id:${ref.linkedinCompanyId}`;
  const name = normalizeCompanyName(ref.name);
  return name ? `name:${name}` : null;
}

// A /search/ companyLinkedinUrl means "no company page": the ref is keyed by
// name. A numeric /company/<digits> URL (the employees actor's form) is the
// LinkedIn company id, not a universal name.
export function companyRefFromPosition(p: {
  companyName: string | null;
  companyId?: string | number | null;
  companyLinkedinUrl: string | null;
  companyUniversalName?: string | null;
}): CompanyRef {
  const name = clampText(p.companyName, 200);
  const rawId = p.companyId == null ? null : String(p.companyId).trim();
  let linkedinCompanyId = rawId && COMPANY_ID.test(rawId) ? rawId : null;
  let universalName =
    p.companyUniversalName && isSafeLinkedinSlug(p.companyUniversalName)
      ? p.companyUniversalName
      : null;

  if (!isLinkedinSearchUrl(p.companyLinkedinUrl)) {
    const slug = companySlugFromUrl(p.companyLinkedinUrl);
    if (slug && NUMERIC_SLUG.test(slug)) {
      linkedinCompanyId ??= slug;
    } else if (slug) {
      universalName ??= slug;
    }
  }

  const linkedinUrl = universalName
    ? canonicalCompanyUrl(universalName)
    : linkedinCompanyId && NUMERIC_SLUG.test(linkedinCompanyId)
      ? canonicalCompanyUrl(linkedinCompanyId)
      : null;

  return { name, universalName, linkedinCompanyId, linkedinUrl };
}

function aliasMatches(c: CompetitorMatcher, normalizedName: string): boolean {
  if (normalizeCompanyName(c.name) === normalizedName) return true;
  return c.aliases.some((a) => normalizeCompanyName(a) === normalizedName);
}

// Order: linkedinCompanyId, then universalName, then an exact alias. Aliases
// are ambiguous ("Chroma"), so they are used only when the ref has no slug,
// and an id-only ref may alias-match only a competitor whose id is not yet
// known (the roster learns competitor ids this way).
export function matchCompetitor(
  ref: CompanyRef | null,
  competitors: readonly CompetitorMatcher[],
): CompetitorMatcher | null {
  if (!ref) return null;
  if (ref.linkedinCompanyId) {
    const byId = competitors.find(
      (c) => c.linkedinCompanyId === ref.linkedinCompanyId,
    );
    if (byId) return byId;
  }
  const un = lower(ref.universalName);
  if (un) {
    return (
      competitors.find((c) => c.universalName.toLowerCase() === un) ?? null
    );
  }
  const name = normalizeCompanyName(ref.name);
  if (!name) return null;
  return (
    competitors.find(
      (c) =>
        aliasMatches(c, name) &&
        (ref.linkedinCompanyId == null || c.linkedinCompanyId == null),
    ) ?? null
  );
}

// Every key a past employer is stored under (RadarPerson.pastCompanies,
// docs/competitor-radar.md 4.9): its slug and id, and its normalised name
// only when it has no slug (aliases are ambiguous, like matchCompetitor).
export function pastCompanyKeys(ref: CompanyRef): string[] {
  const keys: string[] = [];
  const un = lower(ref.universalName);
  if (un) keys.push(`un:${un}`);
  if (ref.linkedinCompanyId) keys.push(`id:${ref.linkedinCompanyId}`);
  const name = normalizeCompanyName(ref.name);
  if (!un && name) keys.push(`name:${name}`);
  return keys;
}

// A stored past-company key names this competitor.
export function pastCompanyKeyMatches(
  key: string,
  c: Pick<
    CompetitorMatcher,
    "name" | "universalName" | "linkedinCompanyId" | "aliases"
  >,
): boolean {
  if (key.startsWith("un:")) {
    return key.slice(3) === c.universalName.toLowerCase();
  }
  if (key.startsWith("id:")) {
    return c.linkedinCompanyId !== null && key.slice(3) === c.linkedinCompanyId;
  }
  if (key.startsWith("name:")) {
    const name = looseCompanyName(key.slice(5));
    return (
      name !== null &&
      [c.name, ...c.aliases].some((a) => looseCompanyName(a) === name)
    );
  }
  return false;
}

// normalizeCompanyName without the legal-form words it keeps (corp, co,
// b.v., ...), applied to both sides of a past-employer name match, so a
// slug-less "Semi Technologies Corp" position matches the "Semi
// Technologies" alias. Not used for company keys (those stay stable).
const LEGAL_FORMS =
  /\b(corp|corporation|co|company|limited|plc|sa|ag|bv|b v|nv|n v|srl|spa|pty|llp|lp|sas|sarl|oy|ab|as)\b/g;
function looseCompanyName(name: string): string | null {
  const n = (normalizeCompanyName(name) ?? "")
    .replace(LEGAL_FORMS, " ")
    .replace(/\s+/g, " ")
    .trim();
  return n || null;
}

export function isSelfCompany(ref: CompanyRef | null): boolean {
  if (!ref) return false;
  const un = lower(ref.universalName);
  if (
    un &&
    RADAR_SELF_COMPANY.universalNames.some((s) => s.toLowerCase() === un)
  ) {
    return true;
  }
  const name = normalizeCompanyName(ref.name);
  if (!name) return false;
  return [RADAR_SELF_COMPANY.name, ...RADAR_SELF_COMPANY.aliases].some(
    (a) => normalizeCompanyName(a) === name,
  );
}

export function isInvestorCompany(ref: CompanyRef | null): boolean {
  if (!ref) return false;
  const un = lower(ref.universalName);
  if (
    un &&
    RADAR_INVESTOR_COMPANIES.universalNames.some((s) => s.toLowerCase() === un)
  ) {
    return true;
  }
  return (
    ref.name != null && RADAR_INVESTOR_COMPANIES.namePattern.test(ref.name)
  );
}

export function classifyCompany(
  ref: CompanyRef,
  competitors: readonly CompetitorMatcher[],
): { excludedAs: CompanyExclusion | null; competitorId: string | null } {
  const competitor = matchCompetitor(ref, competitors);
  if (competitor)
    return { excludedAs: "competitor", competitorId: competitor.id };
  if (isSelfCompany(ref)) return { excludedAs: "self", competitorId: null };
  if (isInvestorCompany(ref))
    return { excludedAs: "investor", competitorId: null };
  return { excludedAs: null, competitorId: null };
}
