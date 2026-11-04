import {
  SDR_BLOCKED_ACCOUNT_STATUSES,
  SDR_COMPETITOR_COMPANIES,
  SDR_LINEAR_LABELS,
  SDR_LINKEDIN_TITLES_EQUIVALENT,
  SDR_LINKEDIN_TITLES_EXACT,
  SDR_OWN_DOMAINS,
  SDR_PERSONAL_EMAIL_DOMAINS,
} from "./config";
import type { LinearCard } from "./linear";
import {
  accountStatusKey,
  type MonacoAccount,
  type MonacoContact,
  type MonacoOpportunity,
} from "./monaco";
import type { JsonValue } from "./types";

// Pure screening rules for the outbound lanes (docs/sdr-tasks.md SDR 1 and
// SDR 3). Every reason is a fixed code so the ledger and run report stay
// content-free and comparable across runs.

const DAY_MS = 86_400_000;

export function normalizeCompany(name: string | null | undefined): string {
  return (name ?? "")
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|corp|co|gmbh|labs?|ai|hq)\b\.?/g, " ")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

export function companyMatches(
  name: string | null | undefined,
  list: readonly string[],
): boolean {
  const n = normalizeCompany(name);
  if (!n) return false;
  return list.some((entry) => {
    const e = normalizeCompany(entry);
    return e.length > 0 && e === n;
  });
}

export function emailDomainOf(email: string | null | undefined): string | null {
  const at = (email ?? "").trim().toLowerCase().lastIndexOf("@");
  if (at < 0) return null;
  const domain = (email ?? "")
    .trim()
    .toLowerCase()
    .slice(at + 1);
  return domain || null;
}

// Contact notes that rule out email (SDR 1 step 3).
const NO_EMAIL_NOTE =
  /linkedin[\s-]*only|only\s+(via|on|through)\s+linkedin|(do\s*not|don'?t|never|no)\s+e-?mail|not\s+to\s+e-?mail|work\s+e-?mail\s+first|get\s+(a\s+)?work\s+e-?mail|need(s)?\s+(a\s+)?work\s+e-?mail/i;

export type EmailSkipReason =
  | "no_email"
  | "personal_domain"
  | "university"
  | "own_domain"
  | "notes_no_email"
  | "competitor"
  | "do_not_contact"
  | "same_account_in_run"
  | "opted_out"
  | "already_enrolled";

export function emailScreen(
  c: MonacoContact,
  ctx: {
    pickedAccounts: ReadonlySet<string>;
    optedOut: ReadonlySet<string>;
    enrolled: ReadonlySet<string>;
    competitors?: readonly string[];
  },
): EmailSkipReason | null {
  const domain = emailDomainOf(c.email);
  if (!domain) return "no_email";
  if (c.do_not_contact === true) return "do_not_contact";
  if (ctx.optedOut.has(c.id)) return "opted_out";
  if (ctx.enrolled.has(c.id)) return "already_enrolled";
  if ((SDR_PERSONAL_EMAIL_DOMAINS as readonly string[]).includes(domain)) {
    return "personal_domain";
  }
  if (domain.endsWith(".edu") || /(^|\.)ac\.[a-z]{2,}$/.test(domain)) {
    return "university";
  }
  if (
    (SDR_OWN_DOMAINS as readonly string[]).some(
      (own) => domain === own || domain.endsWith(`.${own}`),
    )
  ) {
    return "own_domain";
  }
  if (c.notes && NO_EMAIL_NOTE.test(c.notes)) return "notes_no_email";
  if (
    companyMatches(c.account_name, ctx.competitors ?? SDR_COMPETITOR_COMPANIES)
  ) {
    return "competitor";
  }
  if (c.account_id && ctx.pickedAccounts.has(c.account_id)) {
    return "same_account_in_run";
  }
  return null;
}

// SDR 3 step 2: cards passed over without screening and without counting
// toward the 36 screened.
export type CardPassReason =
  | "warm_intro"
  | "tier_1"
  | "recently_skipped"
  | "already_enrolled"
  | "reserved_company";

const TIER_1 = /\btier\s*1\b(?!\d)/i;
const NOTE_DATE = /^SDR (skipped|enrolled) (\d{4}-\d{2}-\d{2})/;

export function cardPassOver(
  card: LinearCard,
  ctx: {
    now: Date;
    reservedCompanies: readonly string[];
    enrolledIssueIds: ReadonlySet<string>;
    skipCooldownDays: number;
  },
): CardPassReason | null {
  if (card.labelIds.includes(SDR_LINEAR_LABELS.warmIntros)) return "warm_intro";
  if (TIER_1.test(card.description)) return "tier_1";
  if (ctx.enrolledIssueIds.has(card.id)) return "already_enrolled";
  for (const note of card.notes) {
    const m = NOTE_DATE.exec(note.body.trim());
    if (!m) continue;
    if (m[1] === "enrolled") return "already_enrolled";
    const at = Date.parse(`${m[2]}T12:00:00Z`);
    if (
      Number.isFinite(at) &&
      ctx.now.getTime() - at < ctx.skipCooldownDays * DAY_MS
    ) {
      return "recently_skipped";
    }
  }
  if (companyMatches(card.title, ctx.reservedCompanies)) {
    return "reserved_company";
  }
  return null;
}

// SDR 3 step 3: account-level reasons to skip a company.
export type AccountSkipReason =
  | "no_account"
  | "ambiguous_account"
  | "owned_by_other"
  | "account_status"
  | "open_opportunity"
  | "active_sequence"
  | "contacted_recently"
  | "no_target_title";

const CLOSED_OPPORTUNITY = /lost|disqualif/i;

export function accountBlockReason(
  account: MonacoAccount,
  ctx: { operatorUserId: string; now: Date; cooldownDays: number },
): AccountSkipReason | null {
  const ownerId = account.owner?.id ?? null;
  if (ownerId && ownerId !== ctx.operatorUserId) return "owned_by_other";
  const status = accountStatusKey(account.status);
  if ((SDR_BLOCKED_ACCOUNT_STATUSES as readonly string[]).includes(status)) {
    return "account_status";
  }
  if (account.last_contacted_at) {
    const at = Date.parse(account.last_contacted_at);
    if (
      Number.isFinite(at) &&
      ctx.now.getTime() - at < ctx.cooldownDays * DAY_MS
    ) {
      return "contacted_recently";
    }
  }
  return null;
}

// Any opportunity that is not closed lost or disqualified blocks the account,
// closed-won and plg_customer included (they are customers).
export function hasOpenOpportunity(
  opps: readonly MonacoOpportunity[],
): boolean {
  return opps.some((o) => !CLOSED_OPPORTUNITY.test(o.stage ?? ""));
}

function titleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/co-?founder/g, "cofounder")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function titleHas(title: string, wanted: string): boolean {
  const t = ` ${titleKey(title)} `;
  return t.includes(` ${titleKey(wanted)} `);
}

// The best LinkedIn target at an account: an exact title first (in the
// listed order), then a closest equivalent. Contacts without a LinkedIn URL,
// marked do-not-contact or opted out are never picked.
export function pickLinkedinContact(
  contacts: readonly MonacoContact[],
  optedOut: ReadonlySet<string>,
  titles: { exact: readonly string[]; equivalent: readonly string[] } = {
    exact: SDR_LINKEDIN_TITLES_EXACT,
    equivalent: SDR_LINKEDIN_TITLES_EQUIVALENT,
  },
): MonacoContact | null {
  const eligible = contacts.filter(
    (c) =>
      !!c.linkedin_url &&
      c.do_not_contact !== true &&
      !optedOut.has(c.id) &&
      !!c.title,
  );
  for (const wanted of [...titles.exact, ...titles.equivalent]) {
    const hit = eligible.find((c) => titleHas(c.title ?? "", wanted));
    if (hit) return hit;
  }
  return null;
}

export function contactName(c: MonacoContact): string {
  return (
    [c.first_name, c.last_name].filter(Boolean).join(" ").trim() || "Unknown"
  );
}

// Monaco's exclusion reason as a short code (no free text into the ledger).
export function exclusionCode(info: JsonValue | null | undefined): string {
  let raw = "excluded";
  if (typeof info === "string") {
    raw = info;
  } else if (info && typeof info === "object" && !Array.isArray(info)) {
    const r = info.reason ?? info.code ?? info.message;
    if (typeof r === "string") raw = r;
  }
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 48) || "excluded"
  );
}

// House style for anything the SDR writes: no em or en dashes, one line,
// bounded length.
export function sdrText(text: string, max = 200): string {
  return text
    .replace(/[‒–—―−]/g, ",")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
