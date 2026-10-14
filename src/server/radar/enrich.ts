import "server-only";

import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { companyRefKey, pastCompanyKeys } from "./companies";
import { RADAR_ENRICH } from "./config";
import {
  loadCompetitorMatchers,
  upsertCompanies,
  type IngestCtx,
} from "./ingest";
import { sameProfileUrl } from "./linkedin";
import { normalizeProfileItem } from "./normalize";
import {
  classifyAuthorPersona,
  classifyIcpBuyer,
  isUsLocation,
} from "./persona";
import { isUniqueViolation } from "./runs";
import { personEnrichUrl } from "./signal-rows";
import { tierWindowStart } from "./tiers";
import type { CompanyRef, JsonValue, NormalizedProfile } from "./types";

// Author enrichment (docs/competitor-radar.md 3.6 and 3.11): once per person,
// cached for RADAR_ENRICH.ttlDays, at most RADAR_ENRICH.maxAttempts tries.
// Authors whose headline already failed the persona rule are "skipped" and
// never reach this module, so no money is spent on them.

export async function selectPersonsToEnrich(
  scanId: string,
  limit: number,
): Promise<Array<{ id: string; url: string }>> {
  if (limit <= 0) return [];
  const signals = await db.radarSignal.findMany({
    where: { status: "pending_enrichment", authorPersonId: { not: null } },
    select: { authorPersonId: true, firstSeenScanId: true },
  });
  const fromThisScan = new Set<string>();
  const all = new Set<string>();
  for (const s of signals) {
    if (!s.authorPersonId) continue;
    all.add(s.authorPersonId);
    if (s.firstSeenScanId === scanId) fromThisScan.add(s.authorPersonId);
  }
  if (all.size === 0) return [];

  const persons = await db.radarPerson.findMany({
    where: {
      id: { in: [...all] },
      enrichStatus: "pending",
      enrichAttempts: { lt: RADAR_ENRICH.maxAttempts },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, publicIdentifier: true, linkedinUrl: true },
  });
  // This scan's authors first, then the older backlog.
  const ordered = [
    ...persons.filter((p) => fromThisScan.has(p.id)),
    ...persons.filter((p) => !fromThisScan.has(p.id)),
  ];

  const out: Array<{ id: string; url: string }> = [];
  const unusable: string[] = [];
  for (const p of ordered) {
    if (out.length >= limit) break;
    const url = personEnrichUrl(p);
    if (url) out.push({ id: p.id, url });
    else unusable.push(p.id);
  }
  if (unusable.length > 0) {
    await db.radarPerson.updateMany({
      where: { id: { in: unusable }, enrichStatus: "pending" },
      data: { enrichStatus: "not_found" },
    });
  }
  if (out.length < limit)
    out.push(...(await selectPastCompanyBackfill(limit - out.length)));
  return out;
}

// Spare enrichment slots (docs/competitor-radar.md 4.9): authors enriched
// before past employers were stored (pastCompaniesAt null) whose ready
// signals are inside the tier window are re-enriched once, so the
// ex-colleague rule has their history. Never ahead of a pending author.
async function selectPastCompanyBackfill(
  limit: number,
): Promise<Array<{ id: string; url: string }>> {
  if (limit <= 0) return [];
  const signals = await db.radarSignal.findMany({
    where: {
      status: "ready",
      authorPersonId: { not: null },
      actedAt: { gt: tierWindowStart(new Date()) },
    },
    distinct: ["authorPersonId"],
    select: { authorPersonId: true },
  });
  const ids = signals
    .map((s) => s.authorPersonId)
    .filter((v): v is string => v !== null);
  if (ids.length === 0) return [];
  const persons = await db.radarPerson.findMany({
    where: { id: { in: ids }, enrichStatus: "enriched", pastCompaniesAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, publicIdentifier: true, linkedinUrl: true },
  });
  const out: Array<{ id: string; url: string }> = [];
  for (const p of persons) {
    if (out.length >= limit) break;
    const url = personEnrichUrl(p);
    if (url) out.push({ id: p.id, url });
  }
  return out;
}

type MatchablePerson = {
  id: string;
  linkedinProfileId: string | null;
  publicIdentifier: string | null;
};

// Item -> person: by originalQuery (the URL we sent), then publicIdentifier,
// then profile id. Each pass runs across ALL persons before the next, and a
// profile item is assigned to at most one person.
export function matchEnrichProfiles(
  persons: ReadonlyArray<MatchablePerson & { url: string | null }>,
  profiles: readonly NormalizedProfile[],
): Map<string, NormalizedProfile> {
  const out = new Map<string, NormalizedProfile>();
  const used = new Set<NormalizedProfile>();
  const pass = (
    pred: (person: (typeof persons)[number], p: NormalizedProfile) => boolean,
  ) => {
    for (const person of persons) {
      if (out.has(person.id)) continue;
      const hit = profiles.find((p) => !used.has(p) && pred(person, p));
      if (hit) {
        out.set(person.id, hit);
        used.add(hit);
      }
    }
  };
  pass((person, p) => sameProfileUrl(p.originalQuery, person.url));
  pass(
    (person, p) =>
      person.publicIdentifier !== null &&
      p.publicIdentifier === person.publicIdentifier,
  );
  pass(
    (person, p) =>
      person.linkedinProfileId !== null &&
      p.linkedinProfileId === person.linkedinProfileId,
  );
  return out;
}

export async function applyProfileEnrichment(
  ctx: IngestCtx,
  a: {
    personIds: readonly string[];
    urls: readonly string[];
    items: readonly JsonValue[];
    runSucceeded: boolean;
    // The run stopped on an Apify plan limit: persons it did not return keep
    // their attempts (the limit says nothing about them).
    planLimited?: boolean;
  },
): Promise<{
  enriched: number;
  noCompany: number;
  notFound: number;
  merged: number;
}> {
  const result = { enriched: 0, noCompany: 0, notFound: 0, merged: 0 };
  if (a.personIds.length === 0) return result;

  const persons = await db.radarPerson.findMany({
    where: { id: { in: [...a.personIds] } },
    select: {
      id: true,
      personKey: true,
      linkedinProfileId: true,
      publicIdentifier: true,
      headline: true,
      website: true,
      enrichAttempts: true,
      enrichStatus: true,
    },
  });
  const profiles: NormalizedProfile[] = [];
  for (const raw of a.items) {
    const parsed = normalizeProfileItem(raw);
    if (parsed.ok) profiles.push(parsed.value);
  }

  const matches = matchEnrichProfiles(
    persons.map((person) => ({
      ...person,
      url: a.urls[a.personIds.indexOf(person.id)] ?? null,
    })),
    profiles,
  );
  const refs: CompanyRef[] = [];
  for (const profile of matches.values()) {
    const first = profile?.currentPositions[0];
    if (first) refs.push(first.company);
  }
  const companies = refs.length
    ? await upsertCompanies(refs, await loadCompetitorMatchers())
    : new Map<string, { id: string }>();

  for (const person of persons) {
    const profile = matches.get(person.id) ?? null;
    const attempts = person.enrichAttempts + 1;
    if (!profile && a.planLimited) continue;
    if (!profile && person.enrichStatus === "enriched") {
      // A past-employer backfill that found nothing: not tried again.
      await db.radarPerson.updateMany({
        where: {
          id: person.id,
          enrichStatus: "enriched",
          pastCompaniesAt: null,
        },
        data: { pastCompaniesAt: ctx.now },
      });
      result.notFound += 1;
      continue;
    }
    if (!profile) {
      const finalStatus = a.runSucceeded ? "not_found" : "failed";
      await db.radarPerson.updateMany({
        where: { id: person.id, enrichStatus: "pending" },
        data: {
          enrichAttempts: attempts,
          ...(attempts >= RADAR_ENRICH.maxAttempts
            ? { enrichStatus: finalStatus }
            : {}),
        },
      });
      result.notFound += 1;
      continue;
    }

    const position = profile.currentPositions[0] ?? null;
    const key = position ? companyRefKey(position.company) : null;
    const company = key ? (companies.get(key) ?? null) : null;
    const title = position?.title ?? null;
    const headline = profile.headline ?? person.headline;
    const companyName = position?.company.name ?? null;
    const usLocation = isUsLocation(profile.location);
    // The post's author.website (stored at first sight) or the profile's own:
    // the founder rule needs it ("Founder & CEO" at an AI company).
    const website = profile.website ?? person.website;
    const persona = classifyAuthorPersona({
      title,
      headline,
      companyName,
      website,
    });
    const icp = classifyIcpBuyer({
      title,
      headline,
      isTechnical: persona.isTechnical,
      isUsLocation: usLocation,
    });
    const pastCompanies = [
      ...new Set(
        profile.pastPositions.flatMap((p) => pastCompanyKeys(p.company)),
      ),
    ];
    const data: Prisma.RadarPersonUncheckedUpdateInput = {
      title,
      headline,
      pastCompanies,
      pastCompaniesAt: ctx.now,
      companyId: company?.id ?? null,
      companyName,
      location: profile.location,
      website,
      isUsLocation: usLocation,
      isTechnical: persona.isTechnical,
      personaReason: persona.reason,
      isIcpBuyer: icp.isIcpBuyer,
      icpLevel: icp.level,
      enrichStatus: position ? "enriched" : "no_company",
      enrichAttempts: attempts,
      enrichedAt: ctx.now,
    };
    if (position) result.enriched += 1;
    else result.noCompany += 1;

    // A "pub:" author whose profile id already belongs to another row is the
    // same person: re-point the signals and keep the id-keyed row.
    if (person.personKey.startsWith("pub:") && profile.linkedinProfileId) {
      const other = await db.radarPerson.findUnique({
        where: { linkedinProfileId: profile.linkedinProfileId },
        select: { id: true },
      });
      if (other && other.id !== person.id) {
        await db.$transaction(async (tx) => {
          await tx.radarSignal.updateMany({
            where: { authorPersonId: person.id },
            data: { authorPersonId: other.id },
          });
          await tx.radarPerson.update({ where: { id: other.id }, data });
          await tx.radarPerson.delete({ where: { id: person.id } });
        });
        result.merged += 1;
        continue;
      }
    }
    if (person.enrichStatus === "enriched") {
      // A re-enrichment (past-employer backfill): the author's ready rows
      // go back through the quality stage (rules see the new history; the
      // judge's cached verdicts are reused) before the next tiers.
      await db.radarSignal.updateMany({
        where: {
          authorPersonId: person.id,
          status: "ready",
          qualityVerdict: { not: null },
        },
        data: {
          qualityVerdict: null,
          qualityCheckedAt: null,
          qualityRetryAt: null,
        },
      });
    }
    if (!person.linkedinProfileId && profile.linkedinProfileId) {
      data.linkedinProfileId = profile.linkedinProfileId;
    }
    try {
      await db.radarPerson.update({ where: { id: person.id }, data });
    } catch (error) {
      if (!(error instanceof Error) || !isUniqueViolation(error)) throw error;
      delete data.linkedinProfileId;
      await db.radarPerson.update({ where: { id: person.id }, data });
    }
  }
  return result;
}
