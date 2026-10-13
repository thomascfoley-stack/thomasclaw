import "server-only";

// Author relevance (technical persona) and ICP buyer classification
// (docs/competitor-radar.md sections 4.3 and 4.4). Keyword lists live in
// config.ts; exclusion always wins over inclusion.
import {
  AUTHOR_HARD_EXCLUDE,
  AUTHOR_SOFT_EXCLUDE,
  AUTHOR_TECH_INCLUDE,
  FOUNDER_EXEC_PATTERN,
  ICP_BUYER_RULES,
  ICP_FIT_THRESHOLD,
  TECH_CONTEXT_PATTERN,
  US_LOCATION_PATTERNS,
} from "./config";
import { normalizeTitle } from "./roles";
import type { IcpBuyerLevel } from "./types";

export type PersonaResult = {
  isTechnical: boolean;
  reason: string;
  headlineExcluded: boolean;
};

// "https://www.acme.ai/x" -> "acme ai" so TECH_CONTEXT can match the TLD.
function websiteHostText(website: string | null | undefined): string {
  if (typeof website !== "string" || !website.trim()) return "";
  const raw = website.trim();
  let host = "";
  try {
    host = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`).hostname;
  } catch {
    return "";
  }
  return host
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/[.-]+/g, " ")
    .trim();
}

// "Solutions Lead at Example AI | Ex-Growth Co" -> "solutions lead | ex-growth
// co": the employer named after "at"/"@" says nothing about the person's role,
// and an "AI" (or "Growth") in a company name must not decide relevance. Live
// data had "<sales-ish title> at <Something> AI" counted as technical.
function withoutEmployers(t: string): string {
  return t
    .split("|")
    .map((seg) => seg.replace(/\s*(?:\bat\b|@)\s.*$/, "").trim())
    .filter((seg) => seg !== "")
    .join(" | ");
}

export function classifyAuthorPersona(a: {
  title: string | null;
  headline: string | null;
  companyName: string | null;
  website?: string | null;
}): PersonaResult {
  // Full text (with employers) for the founder rule's tech context; the role
  // text (employers removed) for the keyword lists.
  const full = normalizeTitle(
    [a.title, a.headline]
      .filter((s): s is string => typeof s === "string" && s.trim() !== "")
      .join(" | "),
  );
  const t = withoutEmployers(full);

  const excluded = AUTHOR_HARD_EXCLUDE.exec(t);
  if (excluded) {
    return {
      isTechnical: false,
      reason: `exclude:${excluded[0]}`,
      // Decided from the headline alone, before enrichment.
      headlineExcluded: a.title == null,
    };
  }

  const included = AUTHOR_TECH_INCLUDE.exec(t);
  if (included) {
    return {
      isTechnical: true,
      reason: `include:${included[0]}`,
      headlineExcluded: false,
    };
  }

  const soft = AUTHOR_SOFT_EXCLUDE.exec(t);
  if (soft) {
    return {
      isTechnical: false,
      reason: `soft_exclude:${soft[0]}`,
      headlineExcluded: false,
    };
  }

  if (FOUNDER_EXEC_PATTERN.test(t)) {
    const context = [
      full,
      normalizeTitle(a.companyName),
      websiteHostText(a.website),
    ];
    if (context.some((c) => c && TECH_CONTEXT_PATTERN.test(c))) {
      return {
        isTechnical: true,
        reason: "founder_tech",
        headlineExcluded: false,
      };
    }
  }

  return { isTechnical: false, reason: "no_match", headlineExcluded: false };
}

export function classifyIcpBuyer(a: {
  title: string | null;
  headline: string | null;
  isTechnical: boolean;
  isUsLocation: boolean;
}): { level: IcpBuyerLevel | null; isIcpBuyer: boolean } {
  const t = normalizeTitle(a.title ?? a.headline);
  const rule = t ? ICP_BUYER_RULES.find((r) => r.pattern.test(t)) : undefined;
  const level = rule?.level ?? null;
  return {
    level,
    isIcpBuyer: a.isTechnical && level != null && a.isUsLocation,
  };
}

export function isUsLocation(text: string | null | undefined): boolean {
  if (typeof text !== "string") return false;
  const s = text.trim();
  if (!s) return false;
  return US_LOCATION_PATTERNS.some((p) => p.test(s));
}

export function isIcpQualifiedCompany(c: {
  icpFit: number | null;
  hasIcpBuyer: boolean;
}): boolean {
  if (c.icpFit != null) return c.icpFit >= ICP_FIT_THRESHOLD;
  return c.hasIcpBuyer;
}
