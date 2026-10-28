import "server-only";

import { db } from "~/server/clients/db";
import {
  ACCOUNT_MARK_LABELS,
  MARK_BULK_MAX,
  MARK_NOTE_MAX,
  type AccountMark,
  type MarkSource,
} from "./config";
import { companySlugFromUrl, normalizeCompanyName } from "./linkedin";

// Account marks (docs/radar-marks.md). A mark is a permanent team decision
// ("In CRM", "Acted on", "Customer", "Not a fit"): the account leaves the
// queue, the feed, the brief and Slack and does not come back on new
// activity. Signals keep being stored and tiered, so clearing the mark shows
// the account with its full history. Unposted signals of a marked account
// are claimed "skipped:marked" so they never post later.

export type MarkActor = { userId: string; email: string };

export type MarkResult = {
  marked: string[];
  skipped: number;
};

function cleanNote(note: string | null | undefined): string | null {
  const t = note?.trim() ?? "";
  return t ? t.slice(0, MARK_NOTE_MAX) : null;
}

export async function markAccounts(a: {
  companyIds: readonly string[];
  mark: AccountMark;
  note: string | null;
  source: MarkSource;
  actor: MarkActor;
  // companyId -> CRM record, e.g. "hubspot:123" (CRM matches only).
  crmRefs?: ReadonlyMap<string, string>;
  now?: Date;
}): Promise<MarkResult> {
  const now = a.now ?? new Date();
  const ids = [...new Set(a.companyIds)].slice(0, MARK_BULK_MAX);
  if (ids.length === 0) return { marked: [], skipped: 0 };
  const note = cleanNote(a.note);
  const rows = await db.radarCompany.findMany({
    where: { id: { in: ids }, excludedAs: null },
    select: { id: true, markedAs: true },
  });
  const target = rows.map((r) => r.id);
  if (target.length === 0) return { marked: [], skipped: ids.length };

  if (a.crmRefs && a.crmRefs.size > 0) {
    for (const id of target) {
      const crmRef = a.crmRefs.get(id) ?? null;
      await db.radarCompany.updateMany({
        where: { id },
        data: {
          markedAs: a.mark,
          markedAt: now,
          markedByEmail: a.actor.email,
          markNote: note,
          markSource: a.source,
          crmRef,
        },
      });
    }
  } else {
    await db.radarCompany.updateMany({
      where: { id: { in: target } },
      data: {
        markedAs: a.mark,
        markedAt: now,
        markedByEmail: a.actor.email,
        markNote: note,
        markSource: a.source,
      },
    });
  }
  // Never post what is already queued for these accounts.
  await db.radarSignal.updateMany({
    where: {
      companyId: { in: target },
      publishedAt: null,
      publishClaimToken: null,
    },
    data: { publishClaimToken: "skipped:marked", publishClaimedAt: now },
  });
  const label = ACCOUNT_MARK_LABELS[a.mark].label;
  const summary = `Marked ${label}${note ? `: ${note}` : ""}`.slice(0, 200);
  await db.radarAction.createMany({
    data: target.map((companyId) => ({
      kind: "note",
      riskClass: "r2",
      status: "done_manually",
      companyId,
      payload: { text: summary, mark: a.mark, source: a.source },
      summary,
      actorUserId: a.actor.userId,
      actorEmail: a.actor.email,
      sentAt: now,
    })),
  });
  return { marked: target, skipped: ids.length - target.length };
}

export async function unmarkAccount(a: {
  companyId: string;
  actor: MarkActor;
  now?: Date;
}): Promise<{ ok: true; was: string | null } | { ok: false }> {
  const now = a.now ?? new Date();
  const row = await db.radarCompany.findFirst({
    where: { id: a.companyId, excludedAs: null },
    select: { id: true, markedAs: true },
  });
  if (!row) return { ok: false };
  if (row.markedAs === null) return { ok: true, was: null };
  await db.radarCompany.updateMany({
    where: { id: row.id },
    data: {
      markedAs: null,
      markedAt: null,
      markedByEmail: null,
      markNote: null,
      markSource: null,
      crmRef: null,
      // "done" would otherwise hide it again until new activity.
      triageStatus: null,
      snoozedUntil: null,
      triageUpdatedAt: now,
      triageByEmail: a.actor.email,
    },
  });
  await db.radarAction.create({
    data: {
      kind: "note",
      riskClass: "r2",
      status: "done_manually",
      companyId: row.id,
      payload: { text: "Mark cleared", was: row.markedAs },
      summary: "Mark cleared",
      actorUserId: a.actor.userId,
      actorEmail: a.actor.email,
      sentAt: now,
    },
    select: { id: true },
  });
  return { ok: true, was: row.markedAs };
}

// ---- matching a pasted list ------------------------------------------------

export type ListEntry =
  | { kind: "linkedin"; raw: string; key: string }
  | { kind: "domain"; raw: string; key: string }
  | { kind: "name"; raw: string; key: string };

const DOMAIN =
  /^(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:[/:?#].*)?$/i;

// One entry per line (or comma/semicolon/tab separated): a LinkedIn company
// URL, a domain or website, or a company name. Pure.
export function parseCompanyList(text: string): ListEntry[] {
  const out: ListEntry[] = [];
  const seen = new Set<string>();
  for (const part of text.split(/[\n\r,;\t]+/)) {
    const raw = part.trim();
    if (!raw || raw.length > 300) continue;
    let entry: ListEntry | null = null;
    const slug = /linkedin\.com\/company\//i.test(raw)
      ? companySlugFromUrl(raw)?.toLowerCase()
      : null;
    if (slug) entry = { kind: "linkedin", raw, key: slug };
    else {
      const domain = !/\s/.test(raw)
        ? DOMAIN.exec(raw)?.[1]?.toLowerCase()
        : null;
      if (domain)
        entry = { kind: "domain", raw, key: domain.replace(/^www\./, "") };
      else {
        const name = normalizeCompanyName(raw);
        if (name) entry = { kind: "name", raw, key: name };
      }
    }
    if (!entry) continue;
    const dedupe = `${entry.kind}:${entry.key}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    out.push(entry);
    if (out.length >= MARK_BULK_MAX) break;
  }
  return out;
}

export type CompanyMatch = {
  companyId: string;
  name: string;
  tier: string | null;
  markedAs: string | null;
  matchedBy: string;
};

// The Radar accounts a pasted list names. Names match the normalised name
// (also the domain's first label, "acme.com" -> "acme"); every entry that
// matched nothing is returned so the user sees it.
export async function matchCompanyList(text: string): Promise<{
  matches: CompanyMatch[];
  unmatched: string[];
}> {
  const entries = parseCompanyList(text);
  if (entries.length === 0) return { matches: [], unmatched: [] };
  const companies = await db.radarCompany.findMany({
    where: { excludedAs: null },
    select: {
      id: true,
      name: true,
      tier: true,
      markedAs: true,
      universalName: true,
      domain: true,
      nameKey: true,
    },
  });
  const byUniversal = new Map<string, (typeof companies)[number]>();
  const byDomain = new Map<string, (typeof companies)[number]>();
  const byName = new Map<string, Array<(typeof companies)[number]>>();
  for (const c of companies) {
    if (c.universalName) byUniversal.set(c.universalName.toLowerCase(), c);
    if (c.domain) byDomain.set(c.domain.toLowerCase().replace(/^www\./, ""), c);
    for (const key of [normalizeCompanyName(c.name), c.nameKey]) {
      if (!key) continue;
      const list = byName.get(key) ?? [];
      if (!list.includes(c)) list.push(c);
      byName.set(key, list);
    }
  }
  const matches = new Map<string, CompanyMatch>();
  const unmatched: string[] = [];
  const add = (c: (typeof companies)[number], matchedBy: string) => {
    if (!matches.has(c.id)) {
      matches.set(c.id, {
        companyId: c.id,
        name: c.name,
        tier: c.tier,
        markedAs: c.markedAs,
        matchedBy,
      });
    }
  };
  for (const e of entries) {
    let hits: Array<(typeof companies)[number]> = [];
    if (e.kind === "linkedin") {
      const c = byUniversal.get(e.key);
      if (c) hits = [c];
    } else if (e.kind === "domain") {
      const c = byDomain.get(e.key);
      if (c) hits = [c];
      else {
        const label = normalizeCompanyName(e.key.split(".")[0] ?? "");
        hits = (label ? byName.get(label) : undefined) ?? [];
      }
    } else {
      hits = byName.get(e.key) ?? [];
    }
    if (hits.length === 0) unmatched.push(e.raw);
    for (const c of hits) add(c, e.raw);
  }
  return { matches: [...matches.values()], unmatched };
}
