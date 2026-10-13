import "server-only";

// Tracked rep roles (docs/competitor-radar.md section 4.5). The patterns live
// in config.ts (TRACKED_ROLE_RULES, CEO_FOUNDER_PATTERN, CEO_ADJACENT_EXCLUDE,
// REP_ROLE_EXCLUDE, REP_ROLE_SOFT_EXCLUDE, REP_ROLE_SALES_ANCHOR).
import {
  CEO_ADJACENT_EXCLUDE,
  CEO_FOUNDER_PATTERN,
  CEO_PATTERN,
  REP_ROLE_EXCLUDE,
  REP_ROLE_SALES_ANCHOR,
  REP_ROLE_SOFT_EXCLUDE,
  TRACKED_ROLE_RULES,
} from "./config";
import type { TrackedRole } from "./types";

// Lower-case, "&" -> "and", collapse whitespace.
export function normalizeTitle(t: string | null | undefined): string {
  if (typeof t !== "string") return "";
  return t.toLowerCase().replace(/&/g, " and ").replace(/\s+/g, " ").trim();
}

export function classifyTrackedRole(
  title: string | null | undefined,
): TrackedRole | null {
  const t = normalizeTitle(title);
  if (!t) return null;
  // Founders first: "Founder & Head of Sales" is a founder. Titles that only
  // mention the CEO ("Chief of Staff to the CEO") are not.
  const ceoAdjacent = CEO_ADJACENT_EXCLUDE.test(t);
  if (!ceoAdjacent && CEO_FOUNDER_PATTERN.test(t)) return "ceo_founder";
  if (REP_ROLE_EXCLUDE.test(t)) return null;
  // Vertical/segment words exclude only titles with no sales anchor:
  // "Account Executive, Legal Tech" stays an AE, "Legal Counsel" does not.
  if (REP_ROLE_SOFT_EXCLUDE.test(t) && !REP_ROLE_SALES_ANCHOR.test(t)) {
    return null;
  }
  for (const rule of TRACKED_ROLE_RULES) {
    if (rule.pattern.test(t)) return rule.role;
  }
  return null;
}

// CEO only: a founder is not automatically a CEO.
export function isCeoTitle(title: string | null | undefined): boolean {
  const t = normalizeTitle(title);
  return t.length > 0 && CEO_PATTERN.test(t) && !CEO_ADJACENT_EXCLUDE.test(t);
}
