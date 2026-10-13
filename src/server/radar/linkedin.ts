import "server-only";

// LinkedIn URL, slug, text and date helpers for the Competitor Deal Radar
// (docs/competitor-radar.md section 4.1). Pure: no db, no env, no fetch.
// Every *Url column is produced by these functions, so the UI and Slack only
// ever render sanitised https://(www.)linkedin.com URLs.
import { REACTION_VERBS } from "./config";
import type { ReactionTarget, ReactionType } from "./types";

const LINKEDIN_HOSTS: ReadonlySet<string> = new Set([
  "www.linkedin.com",
  "linkedin.com",
]);
const SAFE_SLUG = /^[A-Za-z0-9\-_%.]{1,100}$/;
const EXTERNAL_ID = /^[A-Za-z0-9:_-]{1,100}$/;
// Characters the WHATWG serialiser leaves alone but that must never reach a
// Slack link or an href unencoded.
const EXTRA_ENCODE: Record<string, string> = { "|": "%7C", "'": "%27" };
const UNSAFE_SERIALISED = /[<>|"'`\s\\]/;

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function pathSegments(url: URL): string[] {
  return url.pathname.split("/").filter((s) => s.length > 0);
}

export function safeLinkedinUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  const url = parseUrl(trimmed);
  if (!url) return null;
  if (url.protocol !== "https:") return null;
  if (!LINKEDIN_HOSTS.has(url.hostname.toLowerCase())) return null;
  if (url.port) return null;
  url.username = "";
  url.password = "";
  const out = url.toString().replace(/[|']/g, (c) => EXTRA_ENCODE[c] ?? c);
  return UNSAFE_SERIALISED.test(out) ? null : out;
}

export function stripQuery(url: string | null): string | null {
  if (url == null) return null;
  const parsed = parseUrl(url);
  if (!parsed) {
    const cut = url.split(/[?#]/)[0];
    if (!cut) return null;
    return cut;
  }
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

export function isSafeLinkedinSlug(s: string | null | undefined): boolean {
  return typeof s === "string" && SAFE_SLUG.test(s);
}

// Lenient parse for user-entered and scraped profile URLs: a missing scheme
// or http: is upgraded to https before the host check.
function parseLinkedinInput(raw: string | null | undefined): URL | null {
  if (typeof raw !== "string") return null;
  let s = raw.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`;
  s = s.replace(/^http:/i, "https:");
  const safe = safeLinkedinUrl(s);
  return safe ? parseUrl(safe) : null;
}

export function profileSlugFromUrl(
  url: string | null | undefined,
): string | null {
  const parsed = parseLinkedinInput(url);
  if (!parsed) return null;
  const [first, slug] = pathSegments(parsed);
  if (first?.toLowerCase() !== "in" || !slug) return null;
  return isSafeLinkedinSlug(slug) ? slug : null;
}

// https://www.linkedin.com/in/<slug>: host lower-cased, query, hash and
// trailing slash dropped, slug case kept (URN-style slugs are case-sensitive).
export function normalizeProfileUrl(
  url: string | null | undefined,
): string | null {
  const slug = profileSlugFromUrl(url);
  return slug ? `https://www.linkedin.com/in/${slug}` : null;
}

// Exact match only (raw, or both normalized to /in/<slug>): a prefix such as
// /in/jsmith must never match /in/jsmith1.
export function sameProfileUrl(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const na = normalizeProfileUrl(a);
  return na !== null && na === normalizeProfileUrl(b);
}

export function canonicalProfileUrl(publicIdentifier: string): string {
  if (!isSafeLinkedinSlug(publicIdentifier)) {
    throw new Error("Unsafe LinkedIn profile slug");
  }
  return `https://www.linkedin.com/in/${publicIdentifier}`;
}

export function companySlugFromUrl(
  url: string | null | undefined,
): string | null {
  const parsed = parseLinkedinInput(url);
  if (!parsed) return null;
  const [first, slug] = pathSegments(parsed);
  if (first?.toLowerCase() !== "company" || !slug) return null;
  return isSafeLinkedinSlug(slug) ? slug : null;
}

export function isLinkedinSearchUrl(url: string | null | undefined): boolean {
  const parsed = parseLinkedinInput(url);
  if (!parsed) return false;
  return pathSegments(parsed)[0]?.toLowerCase() === "search";
}

export function canonicalCompanyUrl(universalName: string): string {
  if (!isSafeLinkedinSlug(universalName)) {
    throw new Error("Unsafe LinkedIn company slug");
  }
  return `https://www.linkedin.com/company/${universalName}`;
}

const COMPANY_SUFFIXES = /\b(inc|llc|ltd|gmbh)\b/g;

// Lower-case; strip punctuation and the inc/llc/ltd/gmbh suffixes; collapse
// whitespace. Used to key companies that have no LinkedIn page.
export function normalizeCompanyName(
  name: string | null | undefined,
): string | null {
  if (typeof name !== "string") return null;
  const out = name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(COMPANY_SUFFIXES, " ")
    .replace(/\s+/g, " ")
    .trim();
  return out ? out : null;
}

// "<Rep Name> likes this", "found <X>'s comment on this funny", ... A name can
// contain a verb ("Joy Love likes this"), so the verb that appears LAST wins.
export function parseReactionType(
  action: string | null | undefined,
): ReactionType {
  if (typeof action !== "string") return "unknown";
  let best: { type: ReactionType; index: number } | null = null;
  for (const verb of REACTION_VERBS) {
    const flags = verb.pattern.flags.includes("g")
      ? verb.pattern.flags
      : `${verb.pattern.flags}g`;
    for (const m of action.matchAll(new RegExp(verb.pattern.source, flags))) {
      if (!best || m.index > best.index)
        best = { type: verb.type, index: m.index };
    }
  }
  return best?.type ?? "unknown";
}

export function parseReactionTarget(
  action: string | null | undefined,
): ReactionTarget {
  return typeof action === "string" && /comment on this/i.test(action)
    ? "comment"
    : "post";
}

// Trimmed, NUL-free (Postgres text rejects \u0000), at most `max` characters.
export function clampText(
  s: string | null | undefined,
  max: number,
): string | null {
  if (typeof s !== "string") return null;
  const cleaned = s.replace(/\u0000/g, "").trim();
  if (!cleaned) return null;
  if (cleaned.length <= max) return cleaned;
  if (max <= 1) return cleaned.slice(0, Math.max(0, max));
  return `${cleaned.slice(0, max - 1).trimEnd()}…`;
}

export function parseApifyDate(
  iso: string | null | undefined,
  ms?: number | null,
): Date | null {
  if (typeof iso === "string" && iso.trim()) {
    const t = Date.parse(iso);
    if (Number.isFinite(t)) return new Date(t);
  }
  if (typeof ms === "number" && Number.isFinite(ms)) {
    const d = new Date(ms);
    if (Number.isFinite(d.getTime())) return d;
  }
  return null;
}

export function isValidExternalId(id: string): boolean {
  return EXTERNAL_ID.test(id);
}

// "Jordan Example" -> "Jordan E." (Slack lines and tier reasons).
export function shortPersonName(name: string | null): string | null {
  if (!name) return null;
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  if (!first) return null;
  const last = parts.length > 1 ? parts[parts.length - 1] : undefined;
  const initial = last ? Array.from(last)[0] : undefined;
  return initial ? `${first} ${initial.toUpperCase()}.` : first;
}
