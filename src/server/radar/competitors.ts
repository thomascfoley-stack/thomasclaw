import "server-only";

import { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { RADAR_COMPETITORS } from "./config";
import { canonicalCompanyUrl, companySlugFromUrl } from "./linkedin";

// The competitor list (docs/radar-competitors-plan.md C1, C5). The table is
// the source of truth: config.ts is only seeded (insert-if-missing) so a
// fresh database starts with the ten original competitors, and competitors
// added from Settings or by the agent survive every scan. Competitors are
// paused (active=false), never deleted: reps, signals and history stay.

export const COMPETITOR_SOURCES = ["seed", "manual", "agent"] as const;
export type CompetitorSource = (typeof COMPETITOR_SOURCES)[number];

export const COMPETITOR_NAME_MAX = 80;
export const COMPETITOR_NOTES_MAX = 1000;
export const COMPETITOR_ALIASES_MAX = 12;
const ALIAS_MAX = 60;
const SLUG_MAX = 40;
const SLUG_ATTEMPTS = 20;

export type CompetitorWriteResult =
  | { ok: true; id: string; slug: string; name: string; changed: boolean }
  | {
      ok: false;
      code: "NOT_FOUND" | "CONFLICT" | "BAD_REQUEST";
      message: string;
    };

export type AddCompetitorResult =
  | {
      ok: true;
      id: string;
      slug: string;
      name: string;
      // "created": a new row. "resumed": a paused competitor with the same
      // LinkedIn page was switched back on instead of duplicated.
      kind: "created" | "resumed";
    }
  | { ok: false; code: "CONFLICT" | "BAD_REQUEST"; message: string };

function isUniqueViolation(error: Error): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

// Inserts the config.ts competitors that are not in the table yet (by slug or
// LinkedIn page). Never updates or deactivates a row: the table owns them.
export async function seedCompetitors(): Promise<number> {
  const res = await db.radarCompetitor.createMany({
    data: RADAR_COMPETITORS.map((c) => ({
      slug: c.slug,
      name: c.name,
      linkedinUrl: c.linkedinUrl,
      linkedinUniversalName: c.universalName,
      aliases: [...c.aliases],
      active: true,
      source: "seed",
    })),
    skipDuplicates: true,
  });
  return res.count;
}

// "Zilliz (Milvus)" -> "zilliz-milvus"; "" -> "competitor".
export function competitorSlugFromName(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, "");
  return slug || "competitor";
}

// "pinecone-io" -> "Pinecone Io": the default name when none is given.
export function competitorNameFromUniversalName(universalName: string): string {
  return universalName
    .split(/[-_]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
    .slice(0, COMPETITOR_NAME_MAX);
}

// Lower-case, trimmed, deduplicated, bounded. The competitor's own name is
// always an alias (matchCompetitor compares names case-insensitively).
export function normalizeAliases(
  raw: readonly string[],
  name: string,
): string[] {
  const out: string[] = [];
  for (const value of [name, ...raw]) {
    const alias = value.toLowerCase().replace(/\s+/g, " ").trim();
    if (!alias || alias.length > ALIAS_MAX || out.includes(alias)) continue;
    out.push(alias);
    if (out.length >= COMPETITOR_ALIASES_MAX) break;
  }
  return out;
}

function cleanName(raw: string | null | undefined): string | null {
  const name = raw?.replace(/\s+/g, " ").trim() ?? "";
  if (!name) return null;
  return name.slice(0, COMPETITOR_NAME_MAX);
}

function cleanNotes(raw: string | null | undefined): string | null {
  const notes = raw?.trim() ?? "";
  if (!notes) return null;
  return notes.slice(0, COMPETITOR_NOTES_MAX);
}

async function freeSlug(base: string): Promise<string | null> {
  const taken = new Set(
    (
      await db.radarCompetitor.findMany({
        where: { slug: { startsWith: base } },
        select: { slug: true },
      })
    ).map((r) => r.slug),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; n <= SLUG_ATTEMPTS; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  return null;
}

export async function addCompetitor(a: {
  linkedinUrl: string;
  name: string | null;
  aliases: readonly string[];
  notes: string | null;
  source: Exclude<CompetitorSource, "seed">;
  actorEmail: string | null;
}): Promise<AddCompetitorResult> {
  const universalName = companySlugFromUrl(a.linkedinUrl);
  if (!universalName) {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message:
        "Use a LinkedIn company page URL like https://www.linkedin.com/company/<name>.",
    };
  }
  const linkedinUrl = canonicalCompanyUrl(universalName);
  const name =
    cleanName(a.name) ?? competitorNameFromUniversalName(universalName);

  const existing = await db.radarCompetitor.findUnique({
    where: { linkedinUniversalName: universalName },
    select: { id: true, slug: true, name: true, active: true },
  });
  if (existing) {
    if (existing.active) {
      return {
        ok: false,
        code: "CONFLICT",
        message: `${existing.name} is already tracked.`,
      };
    }
    await db.radarCompetitor.updateMany({
      where: { id: existing.id, active: false },
      data: { active: true, pausedAt: null, pausedByEmail: null },
    });
    return {
      ok: true,
      id: existing.id,
      slug: existing.slug,
      name: existing.name,
      kind: "resumed",
    };
  }

  const slug = await freeSlug(competitorSlugFromName(name));
  if (!slug) {
    return {
      ok: false,
      code: "CONFLICT",
      message: "Too many competitors share this name. Pick another name.",
    };
  }
  try {
    const created = await db.radarCompetitor.create({
      data: {
        slug,
        name,
        linkedinUrl,
        linkedinUniversalName: universalName,
        aliases: normalizeAliases(a.aliases, name),
        active: true,
        source: a.source,
        addedByEmail: a.actorEmail,
        notes: cleanNotes(a.notes),
      },
      select: { id: true, slug: true, name: true },
    });
    return { ok: true, ...created, kind: "created" };
  } catch (error) {
    if (error instanceof Error && isUniqueViolation(error)) {
      return {
        ok: false,
        code: "CONFLICT",
        message: "This competitor was just added by someone else.",
      };
    }
    throw error;
  }
}

export async function updateCompetitor(
  id: string,
  patch: {
    name?: string;
    aliases?: readonly string[];
    notes?: string | null;
  },
): Promise<CompetitorWriteResult> {
  const row = await db.radarCompetitor.findUnique({
    where: { id },
    select: { id: true, slug: true, name: true, aliases: true, notes: true },
  });
  if (!row) {
    return { ok: false, code: "NOT_FOUND", message: "Competitor not found." };
  }
  const name = patch.name !== undefined ? cleanName(patch.name) : row.name;
  if (!name) {
    return { ok: false, code: "BAD_REQUEST", message: "Enter a name." };
  }
  const data: Prisma.RadarCompetitorUpdateInput = {};
  if (name !== row.name) data.name = name;
  if (patch.aliases !== undefined) {
    const aliases = normalizeAliases(patch.aliases, name);
    if (aliases.join("\n") !== row.aliases.join("\n")) data.aliases = aliases;
  } else if (name !== row.name) {
    data.aliases = normalizeAliases(row.aliases, name);
  }
  if (patch.notes !== undefined) {
    const notes = cleanNotes(patch.notes);
    if (notes !== row.notes) data.notes = notes;
  }
  if (Object.keys(data).length === 0) {
    return { ok: true, id: row.id, slug: row.slug, name, changed: false };
  }
  await db.radarCompetitor.update({ where: { id }, data, select: { id: true } });
  return { ok: true, id: row.id, slug: row.slug, name, changed: true };
}

// Pause: no roster or activity scans (the planners filter on
// competitor.active), reps keep their status. Resume: the next roster scan
// picks the competitor up again; nothing is re-baselined here because the
// activity planner's (rep, kind) monitors handle gaps (rebaselineAfterDays).
export async function setCompetitorActive(
  id: string,
  active: boolean,
  actorEmail: string | null,
): Promise<CompetitorWriteResult> {
  const row = await db.radarCompetitor.findUnique({
    where: { id },
    select: { id: true, slug: true, name: true, active: true },
  });
  if (!row) {
    return { ok: false, code: "NOT_FOUND", message: "Competitor not found." };
  }
  if (row.active === active) return { ok: true, ...row, changed: false };
  const res = await db.radarCompetitor.updateMany({
    where: { id, active: !active },
    data: active
      ? { active: true, pausedAt: null, pausedByEmail: null }
      : { active: false, pausedAt: new Date(), pausedByEmail: actorEmail },
  });
  return { ok: true, ...row, changed: res.count === 1 };
}
