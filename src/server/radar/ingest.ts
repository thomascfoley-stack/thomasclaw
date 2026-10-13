import "server-only";

import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import {
  classifyCompany,
  companyRefKey,
  type CompetitorMatcher,
} from "./companies";
import { RADAR_ENRICH } from "./config";
import { isSelfPost, resolveSignalStatus } from "./exclusions";
import { normalizeCompanyName, normalizeProfileUrl } from "./linkedin";
import { normalizeActivityItem } from "./normalize";
import { classifyAuthorPersona } from "./persona";
import { effectiveMonitorState } from "./plan";
import { isUniqueViolation } from "./runs";
import {
  buildSignalRow,
  personSeedFromAuthor,
  type SignalRowInput,
} from "./signal-rows";
import {
  COMPANY_EXCLUSIONS,
  ENRICH_STATUSES,
  PURPOSE_KIND,
  SIGNAL_STATUSES,
  type ActivityPurpose,
  type CompanyExclusion,
  type CompanyRef,
  type EnrichStatus,
  type ExcludedReason,
  type JsonValue,
  type NormalizedActivity,
  type PersonAuthorRef,
  type SignalKind,
  type SignalStatus,
} from "./types";

// Activity ingest (docs/competitor-radar.md 3.8 and 3.11). Signal identity is
// (repId, kind, externalId); createManyAndReturn({ skipDuplicates: true })
// returns exactly the rows this call inserted, i.e. this scan's NEW signals.

export type IngestCtx = { scanId: string; runId: string; now: Date };

export type CompanyInfo = {
  id: string;
  excludedAs: CompanyExclusion | null;
  competitorId: string | null;
};

export type ActivityIngestResult = {
  parsed: number;
  skipped: Record<string, number>;
  inserted: number;
  insertedBaseline: number;
  insertedByStatus: Record<SignalStatus, number>;
};

const DAY_MS = 86_400_000;

export function parseExclusion(value: string | null): CompanyExclusion | null {
  return COMPANY_EXCLUSIONS.find((e) => e === value) ?? null;
}

export function parseEnrichStatus(value: string): EnrichStatus {
  return ENRICH_STATUSES.find((s) => s === value) ?? "pending";
}

function parseSignalStatus(value: string): SignalStatus | null {
  return SIGNAL_STATUSES.find((s) => s === value) ?? null;
}

function unique<T>(values: Iterable<T | null | undefined>): T[] {
  const out = new Set<T>();
  for (const v of values) if (v !== null && v !== undefined) out.add(v);
  return [...out];
}

export async function loadCompetitorMatchers(): Promise<CompetitorMatcher[]> {
  const rows = await db.radarCompetitor.findMany({
    where: { active: true },
    select: {
      id: true,
      slug: true,
      name: true,
      linkedinUniversalName: true,
      linkedinCompanyId: true,
      aliases: true,
    },
  });
  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    universalName: r.linkedinUniversalName,
    linkedinCompanyId: r.linkedinCompanyId,
    aliases: r.aliases,
  }));
}

const COMPANY_SELECT = {
  id: true,
  universalName: true,
  linkedinCompanyId: true,
  nameKey: true,
  excludedAs: true,
  competitorId: true,
} satisfies Prisma.RadarCompanySelect;

type CompanyRow = Prisma.RadarCompanyGetPayload<{
  select: typeof COMPANY_SELECT;
}>;

function companyColumns(ref: CompanyRef): {
  universalName: string | null;
  linkedinCompanyId: string | null;
  nameKey: string | null;
} {
  const universalName = ref.universalName
    ? ref.universalName.toLowerCase()
    : null;
  const linkedinCompanyId = ref.linkedinCompanyId;
  // nameKey ONLY for companies known by name alone (search-URL companies).
  const nameKey =
    !universalName && !linkedinCompanyId
      ? normalizeCompanyName(ref.name)
      : null;
  return { universalName, linkedinCompanyId, nameKey };
}

// createMany skipDuplicates on the three unique columns, then one findMany.
// Fills in missing ids and a newly detected exclusion on existing rows.
export async function upsertCompanies(
  refs: readonly CompanyRef[],
  competitors: readonly CompetitorMatcher[],
): Promise<Map<string, CompanyInfo>> {
  const out = new Map<string, CompanyInfo>();
  const byKey = new Map<string, CompanyRef>();
  for (const ref of refs) {
    const key = companyRefKey(ref);
    if (key && !byKey.has(key)) byKey.set(key, ref);
  }
  if (byKey.size === 0) return out;

  const prepared = [...byKey.entries()].map(([key, ref]) => ({
    key,
    ref,
    cols: companyColumns(ref),
    cls: classifyCompany(ref, competitors),
  }));
  await db.radarCompany.createMany({
    data: prepared.map(({ ref, cols, cls }) => ({
      name: (
        ref.name ??
        cols.universalName ??
        cols.nameKey ??
        cols.linkedinCompanyId ??
        "Unknown company"
      ).slice(0, 200),
      ...cols,
      linkedinUrl: ref.linkedinUrl,
      excludedAs: cls.excludedAs,
      competitorId: cls.competitorId,
    })),
    skipDuplicates: true,
  });

  const uns = unique(prepared.map((p) => p.cols.universalName));
  const ids = unique(prepared.map((p) => p.cols.linkedinCompanyId));
  const names = unique(prepared.map((p) => p.cols.nameKey));
  const rows: CompanyRow[] = await db.radarCompany.findMany({
    where: {
      OR: [
        ...(uns.length ? [{ universalName: { in: uns } }] : []),
        ...(ids.length ? [{ linkedinCompanyId: { in: ids } }] : []),
        ...(names.length ? [{ nameKey: { in: names } }] : []),
      ],
    },
    select: COMPANY_SELECT,
  });

  for (const { key, cols, cls } of prepared) {
    const row =
      (cols.universalName
        ? rows.find((r) => r.universalName === cols.universalName)
        : undefined) ??
      (cols.linkedinCompanyId
        ? rows.find((r) => r.linkedinCompanyId === cols.linkedinCompanyId)
        : undefined) ??
      (cols.nameKey ? rows.find((r) => r.nameKey === cols.nameKey) : undefined);
    if (!row) continue;

    const fill: Prisma.RadarCompanyUpdateInput = {};
    if (cols.universalName && !row.universalName) {
      fill.universalName = cols.universalName;
    }
    if (cols.linkedinCompanyId && !row.linkedinCompanyId) {
      fill.linkedinCompanyId = cols.linkedinCompanyId;
    }
    if (cls.excludedAs && !row.excludedAs) {
      fill.excludedAs = cls.excludedAs;
      fill.competitorId = cls.competitorId;
    }
    if (Object.keys(fill).length > 0) {
      try {
        await db.radarCompany.update({ where: { id: row.id }, data: fill });
        if (fill.excludedAs) {
          row.excludedAs = cls.excludedAs;
          row.competitorId = cls.competitorId;
        }
      } catch (error) {
        if (!(error instanceof Error) || !isUniqueViolation(error)) throw error;
        console.warn(
          `[radar] company ${row.id}: id already used by another row`,
        );
      }
    }
    out.set(key, {
      id: row.id,
      excludedAs: parseExclusion(row.excludedAs),
      competitorId: row.competitorId,
    });
  }
  return out;
}

const PERSON_SELECT = {
  id: true,
  personKey: true,
  linkedinProfileId: true,
  publicIdentifier: true,
  linkedinUrl: true,
  name: true,
  headline: true,
  website: true,
  enrichStatus: true,
  enrichedAt: true,
  isTechnical: true,
  companyId: true,
} satisfies Prisma.RadarPersonSelect;

type PersonRow = Prisma.RadarPersonGetPayload<{ select: typeof PERSON_SELECT }>;

type PersonSeed = ReturnType<typeof personSeedFromAuthor> & {
  website: string | null;
};

function findPerson(
  persons: readonly PersonRow[],
  key: string,
  profileId: string | null,
): PersonRow | null {
  return (
    persons.find((p) => p.personKey === key) ??
    (profileId
      ? persons.find((p) => p.linkedinProfileId === profileId)
      : undefined) ??
    null
  );
}

// Creates unseen authors (classified from their headline right away: a hard
// exclusion means enrichStatus "skipped", never enriched), resets expired
// enrichments, and returns every author keyed by personKey.
async function ensurePersons(
  seeds: readonly PersonSeed[],
  now: Date,
): Promise<Map<string, PersonRow>> {
  const out = new Map<string, PersonRow>();
  if (seeds.length === 0) return out;
  const keys = seeds.map((s) => s.personKey);
  const pids = unique(seeds.map((s) => s.linkedinProfileId));
  const load = () =>
    db.radarPerson.findMany({
      where: {
        OR: [
          { personKey: { in: keys } },
          ...(pids.length ? [{ linkedinProfileId: { in: pids } }] : []),
        ],
      },
      select: PERSON_SELECT,
    });

  let persons = await load();
  const fresh = seeds.filter(
    (s) => !findPerson(persons, s.personKey, s.linkedinProfileId),
  );
  const ttlCutoff = new Date(now.getTime() - RADAR_ENRICH.ttlDays * DAY_MS);
  const expired = persons.filter(
    (p) =>
      p.enrichedAt !== null &&
      p.enrichedAt < ttlCutoff &&
      (p.enrichStatus === "enriched" || p.enrichStatus === "no_company"),
  );

  if (fresh.length > 0) {
    await db.radarPerson.createMany({
      data: fresh.map((s) => {
        const persona = classifyAuthorPersona({
          title: null,
          headline: s.headline,
          companyName: null,
          website: s.website,
        });
        return {
          personKey: s.personKey,
          linkedinProfileId: s.linkedinProfileId,
          publicIdentifier: s.publicIdentifier,
          linkedinUrl: s.linkedinUrl,
          name: s.name,
          headline: s.headline,
          website: s.website,
          isTechnical: persona.isTechnical,
          personaReason: persona.reason,
          enrichStatus: persona.headlineExcluded ? "skipped" : "pending",
        };
      }),
      skipDuplicates: true,
    });
  }
  if (expired.length > 0) {
    await db.radarPerson.updateMany({
      where: {
        id: { in: expired.map((p) => p.id) },
        enrichedAt: { lt: ttlCutoff },
      },
      data: { enrichStatus: "pending", enrichAttempts: 0 },
    });
  }
  // Keep the first website we see for authors created before we had one.
  const siteFills = seeds.flatMap((s) => {
    if (!s.website) return [];
    const p = findPerson(persons, s.personKey, s.linkedinProfileId);
    return p?.website === null ? [{ id: p.id, website: s.website }] : [];
  });
  for (const f of siteFills) {
    await db.radarPerson.updateMany({
      where: { id: f.id, website: null },
      data: { website: f.website },
    });
  }
  if (fresh.length > 0 || expired.length > 0 || siteFills.length > 0) {
    persons = await load();
  }

  for (const s of seeds) {
    const p = findPerson(persons, s.personKey, s.linkedinProfileId);
    if (p) out.set(s.personKey, p);
  }
  return out;
}

type RepRow = {
  id: string;
  competitorId: string;
  isCeo: boolean;
  linkedinUrl: string;
  vanityUrl: string | null;
  linkedinProfileId: string | null;
  signalsFromAt: Date | null;
};

// Learns a rep's vanity URL and profile id from its own activity items, only
// when missing and not already used by another rep.
async function learnRepIdentity(
  mapped: ReadonlyArray<{ n: NormalizedActivity; rep: RepRow }>,
): Promise<void> {
  const vanity = new Map<string, string>();
  const profileIds = new Map<string, string>();
  for (const { n, rep } of mapped) {
    if (!rep.vanityUrl && n.actorVanityUrl && !vanity.has(rep.id)) {
      vanity.set(rep.id, n.actorVanityUrl);
    }
    if (!rep.linkedinProfileId && n.actorId && !profileIds.has(rep.id)) {
      profileIds.set(rep.id, n.actorId);
    }
  }
  if (vanity.size === 0 && profileIds.size === 0) return;

  const taken = await db.radarRep.findMany({
    where: {
      OR: [
        { vanityUrl: { in: [...vanity.values()] } },
        { linkedinProfileId: { in: [...profileIds.values()] } },
      ],
    },
    select: { id: true, vanityUrl: true, linkedinProfileId: true },
  });
  const reps = new Map(mapped.map((m) => [m.rep.id, m.rep]));
  const learn = async (
    repId: string,
    field: "vanityUrl" | "linkedinProfileId",
    value: string,
  ) => {
    if (taken.some((t) => t.id !== repId && t[field] === value)) return;
    try {
      const res = await db.radarRep.updateMany({
        where: { id: repId, [field]: null },
        data: { [field]: value },
      });
      const rep = reps.get(repId);
      if (res.count === 1 && rep) rep[field] = value;
    } catch (error) {
      if (!(error instanceof Error) || !isUniqueViolation(error)) throw error;
    }
  };
  for (const [repId, url] of vanity) await learn(repId, "vanityUrl", url);
  for (const [repId, id] of profileIds)
    await learn(repId, "linkedinProfileId", id);
}

async function knownRepAuthors(
  authors: readonly PersonAuthorRef[],
): Promise<{ byProfileId: Map<string, string>; byUrl: Map<string, string> }> {
  const byProfileId = new Map<string, string>();
  const byUrl = new Map<string, string>();
  const pids = unique(authors.map((a) => a.linkedinProfileId));
  const urls = unique(authors.map((a) => normalizeProfileUrl(a.linkedinUrl)));
  if (pids.length === 0 && urls.length === 0) return { byProfileId, byUrl };
  const reps = await db.radarRep.findMany({
    where: {
      OR: [
        ...(pids.length ? [{ linkedinProfileId: { in: pids } }] : []),
        ...(urls.length ? [{ vanityUrl: { in: urls } }] : []),
      ],
    },
    select: { competitorId: true, linkedinProfileId: true, vanityUrl: true },
  });
  for (const r of reps) {
    if (r.linkedinProfileId)
      byProfileId.set(r.linkedinProfileId, r.competitorId);
    const url = normalizeProfileUrl(r.vanityUrl);
    if (url) byUrl.set(url, r.competitorId);
  }
  return { byProfileId, byUrl };
}

function authorRepCompetitor(
  author: PersonAuthorRef,
  known: { byProfileId: Map<string, string>; byUrl: Map<string, string> },
): string | null {
  if (author.linkedinProfileId) {
    const hit = known.byProfileId.get(author.linkedinProfileId);
    if (hit) return hit;
  }
  const url = normalizeProfileUrl(author.linkedinUrl);
  return url ? (known.byUrl.get(url) ?? null) : null;
}

const NEWER_THAN_STEADY_RUN = "newer_than_steady_run";

// CEO lead dig rows are stored as baseline rows (never posted) and share the
// dedupe key with regular activity rows. An engagement newer than the rep's
// last successful regular run (this scan's, else the monitor's) is new
// activity, not backlog: a dig storing it first would make the next regular
// run drop it as a duplicate, so it would never be posted. Those items are
// left to the next regular run (the lead is re-evaluated against them on
// that scan). Reps that are still baselining (no steady monitor) get no
// cutoff: their next regular run is a baseline run anyway.
export async function digIngestCutoffs(a: {
  scanId: string;
  purpose: ActivityPurpose;
  repIds: readonly string[];
  now: Date;
}): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  if (a.repIds.length === 0) return out;
  const repIds = [...a.repIds];
  const [scan, runs, monitors] = await Promise.all([
    db.radarScan.findUnique({
      where: { id: a.scanId },
      select: { startedAt: true },
    }),
    db.radarApifyRun.findMany({
      where: {
        scanId: a.scanId,
        purpose: a.purpose,
        status: "processed",
        apifyStatus: "SUCCEEDED",
      },
      select: { repIds: true },
    }),
    db.radarRepMonitor.findMany({
      where: { repId: { in: repIds }, kind: PURPOSE_KIND[a.purpose] },
      select: { repId: true, monitoredSince: true, lastSuccessAt: true },
    }),
  ]);
  // This scan's regular run succeeded: finalize will stamp the monitor with
  // the scan's start, and the next regular run reads from there.
  const okThisScan = new Set(runs.flatMap((r) => r.repIds));
  for (const m of monitors) {
    const state = effectiveMonitorState(m, a.now);
    if (state.monitoredSince !== null && state.lastSuccessAt !== null) {
      out.set(m.repId, state.lastSuccessAt);
    }
  }
  if (scan) {
    for (const repId of repIds) {
      if (okThisScan.has(repId)) out.set(repId, scan.startedAt);
    }
  }
  return out;
}

export async function ingestActivityItems(
  ctx: IngestCtx,
  a: {
    purpose: ActivityPurpose;
    repIds: readonly string[];
    items: readonly JsonValue[];
    isBaseline: boolean;
    // CEO lead digs only: per rep, items acted after this are left out
    // (see digIngestCutoffs).
    actedUpTo?: ReadonlyMap<string, Date>;
  },
): Promise<ActivityIngestResult> {
  const result: ActivityIngestResult = {
    parsed: 0,
    skipped: {},
    inserted: 0,
    insertedBaseline: 0,
    insertedByStatus: { pending_enrichment: 0, ready: 0, excluded: 0 },
  };
  const skip = (reason: string) => {
    result.skipped[reason] = (result.skipped[reason] ?? 0) + 1;
  };

  const normalized: NormalizedActivity[] = [];
  for (const raw of a.items) {
    const r = normalizeActivityItem(a.purpose, raw);
    if (r.ok) normalized.push(r.value);
    else skip(r.reason);
  }
  result.parsed = normalized.length;
  if (normalized.length === 0) return result;

  // 1. Map every item to one of the run's reps by the echoed query.profile.
  const reps: RepRow[] = a.repIds.length
    ? await db.radarRep.findMany({
        where: { id: { in: [...a.repIds] } },
        select: {
          id: true,
          competitorId: true,
          isCeo: true,
          linkedinUrl: true,
          vanityUrl: true,
          linkedinProfileId: true,
          signalsFromAt: true,
        },
      })
    : [];
  const exact = new Map(reps.map((r) => [r.linkedinUrl, r]));
  const byNormalized = new Map<string, RepRow>();
  for (const r of reps) {
    const key = normalizeProfileUrl(r.linkedinUrl);
    if (key && !byNormalized.has(key)) byNormalized.set(key, r);
  }
  const mapped: Array<{ n: NormalizedActivity; rep: RepRow }> = [];
  for (const n of normalized) {
    const normKey = normalizeProfileUrl(n.queryProfile);
    const rep =
      (n.queryProfile ? exact.get(n.queryProfile) : undefined) ??
      (normKey ? byNormalized.get(normKey) : undefined);
    if (!rep) {
      skip("unmapped");
      continue;
    }
    const upTo = a.actedUpTo?.get(rep.id);
    if (upTo && n.actedAt && n.actedAt.getTime() > upTo.getTime()) {
      skip(NEWER_THAN_STEADY_RUN);
      continue;
    }
    mapped.push({ n, rep });
  }
  if (mapped.length === 0) return result;
  await learnRepIdentity(mapped);

  // 2. Authors: persons, companies, and authors who are themselves known reps.
  const personAuthors: PersonAuthorRef[] = [];
  const companyRefs: CompanyRef[] = [];
  for (const { n } of mapped) {
    if (n.author.type === "person") personAuthors.push(n.author);
    else companyRefs.push(n.author.company);
  }
  const seeds = new Map<string, PersonSeed>();
  for (const author of personAuthors) {
    if (!seeds.has(author.personKey)) {
      seeds.set(author.personKey, {
        ...personSeedFromAuthor(author),
        website: author.website,
      });
    }
  }
  const [persons, competitors, known] = await Promise.all([
    ensurePersons([...seeds.values()], ctx.now),
    loadCompetitorMatchers(),
    knownRepAuthors(personAuthors),
  ]);
  const companyByKey = await upsertCompanies(companyRefs, competitors);
  const personCompanyIds = unique(
    [...persons.values()].map((p) => p.companyId),
  );
  const personCompanies = new Map<string, CompanyInfo>(
    (personCompanyIds.length
      ? await db.radarCompany.findMany({
          where: { id: { in: personCompanyIds } },
          select: { id: true, excludedAs: true, competitorId: true },
        })
      : []
    ).map((c) => [
      c.id,
      {
        id: c.id,
        excludedAs: parseExclusion(c.excludedAs),
        competitorId: c.competitorId,
      },
    ]),
  );

  // 3. Build rows (pure) and insert; the returned rows are the new ones.
  const rows: SignalRowInput[] = mapped.map(({ n, rep }) => {
    let authorPersonId: string | null = null;
    let company: CompanyInfo | null = null;
    let person: {
      enrichStatus: EnrichStatus;
      isTechnical: boolean;
      headlineExcluded: boolean;
    } | null = null;
    let authorRepCompetitorId: string | null = null;
    if (n.author.type === "person") {
      const p = persons.get(n.author.personKey) ?? null;
      if (p) {
        authorPersonId = p.id;
        const enrichStatus = parseEnrichStatus(p.enrichStatus);
        person = {
          enrichStatus,
          isTechnical: p.isTechnical,
          headlineExcluded: enrichStatus === "skipped",
        };
        company = p.companyId
          ? (personCompanies.get(p.companyId) ?? null)
          : null;
      }
      authorRepCompetitorId = authorRepCompetitor(n.author, known);
    } else {
      const key = companyRefKey(n.author.company);
      company = key ? (companyByKey.get(key) ?? null) : null;
    }
    const status = resolveSignalStatus({
      actedBeforeRepJoined:
        rep.signalsFromAt !== null &&
        n.actedAt !== null &&
        n.actedAt < rep.signalsFromAt,
      selfPost: isSelfPost({
        author: n.author,
        rep: {
          linkedinProfileId: rep.linkedinProfileId,
          vanityUrl: rep.vanityUrl,
        },
        actorVanityUrl: n.actorVanityUrl,
      }),
      repCompetitorId: rep.competitorId,
      authorRepCompetitorId,
      authorType: n.author.type,
      person,
      company,
    });
    return buildSignalRow(n, {
      scanId: ctx.scanId,
      runId: ctx.runId,
      now: ctx.now,
      isBaseline: a.isBaseline,
      rep: { id: rep.id, competitorId: rep.competitorId, isCeo: rep.isCeo },
      authorPersonId,
      companyId: company?.id ?? null,
      status: status.status,
      excludedReason: status.excludedReason,
    });
  });

  const inserted = await db.radarSignal.createManyAndReturn({
    data: rows,
    skipDuplicates: true,
    select: { id: true, status: true, isBaseline: true },
  });
  result.inserted = inserted.length;
  for (const row of inserted) {
    if (row.isBaseline) result.insertedBaseline += 1;
    const status = parseSignalStatus(row.status);
    if (status) result.insertedByStatus[status] += 1;
  }
  // Unmapped or malformed items point at a contract problem; log them.
  const odd = Object.entries(result.skipped).filter(
    ([k]) => k !== "no_author" && k !== NEWER_THAN_STEADY_RUN,
  );
  if (odd.length > 0) {
    console.warn(
      `[radar] ingest run=${ctx.runId} skipped ${JSON.stringify(Object.fromEntries(odd))}`,
    );
  }
  return result;
}

// Re-evaluates pending_enrichment signals once their authors are enriched.
export async function resolvePendingSignals(a: {
  now: Date;
  personIds?: readonly string[];
}): Promise<{ ready: number; excluded: number; stillPending: number }> {
  const out = { ready: 0, excluded: 0, stillPending: 0 };
  const signals = await db.radarSignal.findMany({
    where: {
      status: "pending_enrichment",
      ...(a.personIds ? { authorPersonId: { in: [...a.personIds] } } : {}),
    },
    select: { id: true, repId: true, competitorId: true, authorPersonId: true },
  });
  if (signals.length === 0) return out;

  const personIds = unique(signals.map((s) => s.authorPersonId));
  const persons = new Map(
    (
      await db.radarPerson.findMany({
        where: { id: { in: personIds } },
        select: PERSON_SELECT,
      })
    ).map((p) => [p.id, p]),
  );
  const companies = new Map<string, CompanyInfo>(
    (
      await db.radarCompany.findMany({
        where: {
          id: { in: unique([...persons.values()].map((p) => p.companyId)) },
        },
        select: { id: true, excludedAs: true, competitorId: true },
      })
    ).map((c) => [
      c.id,
      {
        id: c.id,
        excludedAs: parseExclusion(c.excludedAs),
        competitorId: c.competitorId,
      },
    ]),
  );
  const reps = new Map(
    (
      await db.radarRep.findMany({
        where: { id: { in: unique(signals.map((s) => s.repId)) } },
        select: { id: true, linkedinProfileId: true, vanityUrl: true },
      })
    ).map((r) => [r.id, r]),
  );
  const authorRefs = new Map<string, PersonAuthorRef>();
  for (const p of persons.values()) {
    authorRefs.set(p.id, {
      type: "person",
      personKey: p.personKey,
      linkedinProfileId: p.linkedinProfileId,
      publicIdentifier: p.publicIdentifier,
      name: p.name,
      headline: p.headline,
      linkedinUrl: p.linkedinUrl,
      website: null,
    });
  }
  const known = await knownRepAuthors([...authorRefs.values()]);

  const groups = new Map<
    string,
    {
      status: SignalStatus;
      reason: ExcludedReason | null;
      companyId: string | null;
      ids: string[];
    }
  >();
  for (const s of signals) {
    const p = s.authorPersonId ? persons.get(s.authorPersonId) : undefined;
    const author = s.authorPersonId
      ? authorRefs.get(s.authorPersonId)
      : undefined;
    const rep = reps.get(s.repId);
    const enrichStatus = p ? parseEnrichStatus(p.enrichStatus) : "pending";
    const company = p?.companyId ? (companies.get(p.companyId) ?? null) : null;
    const resolved = resolveSignalStatus({
      selfPost:
        !!author &&
        !!rep &&
        isSelfPost({
          author,
          rep: {
            linkedinProfileId: rep.linkedinProfileId,
            vanityUrl: rep.vanityUrl,
          },
          actorVanityUrl: null,
        }),
      repCompetitorId: s.competitorId,
      authorRepCompetitorId: author ? authorRepCompetitor(author, known) : null,
      authorType: "person",
      person: p
        ? {
            enrichStatus,
            isTechnical: p.isTechnical,
            headlineExcluded: enrichStatus === "skipped",
          }
        : null,
      company,
    });
    if (resolved.status === "pending_enrichment") {
      out.stillPending += 1;
      continue;
    }
    if (resolved.status === "ready") out.ready += 1;
    else out.excluded += 1;
    const companyId = company?.id ?? null;
    const key = `${resolved.status}|${resolved.excludedReason ?? ""}|${companyId ?? ""}`;
    const group = groups.get(key) ?? {
      status: resolved.status,
      reason: resolved.excludedReason,
      companyId,
      ids: [],
    };
    group.ids.push(s.id);
    groups.set(key, group);
  }

  for (const g of groups.values()) {
    await db.radarSignal.updateMany({
      where: { id: { in: g.ids }, status: "pending_enrichment" },
      data: {
        status: g.status,
        excludedReason: g.status === "excluded" ? g.reason : null,
        companyId: g.companyId,
        readyAt: g.status === "ready" ? a.now : null,
      },
    });
  }
  return out;
}

// Baseline/freshness per (rep, kind): written only for runs that SUCCEEDED.
export async function markRepMonitorsSucceeded(a: {
  repIds: readonly string[];
  kind: SignalKind;
  at: Date;
}): Promise<void> {
  if (a.repIds.length === 0) return;
  const repIds = [...a.repIds];
  await db.radarRepMonitor.createMany({
    data: repIds.map((repId) => ({
      repId,
      kind: a.kind,
      monitoredSince: a.at,
      lastSuccessAt: a.at,
    })),
    skipDuplicates: true,
  });
  await db.radarRepMonitor.updateMany({
    where: { repId: { in: repIds }, kind: a.kind, monitoredSince: null },
    data: { monitoredSince: a.at },
  });
  await db.radarRepMonitor.updateMany({
    where: { repId: { in: repIds }, kind: a.kind },
    data: { lastSuccessAt: a.at },
  });
}
