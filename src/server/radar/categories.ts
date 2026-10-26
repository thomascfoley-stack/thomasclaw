import "server-only";

import { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { competitorSlugFromName } from "./competitors";

// Competitor categories (docs/radar-competitors-plan.md C4): "Memory
// Company", "Graph Database", ... A category is a row, so one label can't be
// spelled three ways; competitors carry any number of them through
// radar_competitor_category. Deleting a category only detaches it.

export const CATEGORY_COLORS = [
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
] as const;
export type CategoryColor = (typeof CATEGORY_COLORS)[number];

export const CATEGORY_LABEL_MAX = 40;
export const CATEGORY_DESCRIPTION_MAX = 200;
export const CATEGORY_MAX = 50;

export type CategoryRef = {
  id: string;
  slug: string;
  label: string;
  color: CategoryColor | null;
};

export type CategoryWriteResult =
  | { ok: true; id: string; slug: string; label: string; created: boolean }
  | {
      ok: false;
      code: "NOT_FOUND" | "CONFLICT" | "BAD_REQUEST";
      message: string;
    };

const CATEGORY_SELECT = {
  id: true,
  slug: true,
  label: true,
  color: true,
} satisfies Prisma.RadarCategorySelect;

function isUniqueViolation(error: Error): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

export function categoryColorOf(value: string | null): CategoryColor | null {
  return CATEGORY_COLORS.find((c) => c === value) ?? null;
}

function cleanLabel(raw: string): string | null {
  const label = raw.replace(/\s+/g, " ").trim();
  if (!label) return null;
  return label.slice(0, CATEGORY_LABEL_MAX);
}

function toRef(r: {
  id: string;
  slug: string;
  label: string;
  color: string | null;
}): CategoryRef {
  return { id: r.id, slug: r.slug, label: r.label, color: categoryColorOf(r.color) };
}

// Create (no id) or edit a category. The slug follows the label on create
// and never changes afterwards (filters and links keep working). A label
// that collides with another category's slug is a CONFLICT.
export async function upsertCategory(a: {
  id: string | null;
  label: string;
  description: string | null;
  color: CategoryColor | null;
  actorEmail: string | null;
}): Promise<CategoryWriteResult> {
  const label = cleanLabel(a.label);
  if (!label) {
    return { ok: false, code: "BAD_REQUEST", message: "Enter a category name." };
  }
  const trimmed = a.description?.trim() ?? "";
  const description = trimmed ? trimmed.slice(0, CATEGORY_DESCRIPTION_MAX) : null;
  if (a.id) {
    const row = await db.radarCategory.findUnique({
      where: { id: a.id },
      select: { id: true, slug: true },
    });
    if (!row) {
      return { ok: false, code: "NOT_FOUND", message: "Category not found." };
    }
    const clash = await db.radarCategory.findFirst({
      where: { id: { not: a.id }, label: { equals: label, mode: "insensitive" } },
      select: { id: true },
    });
    if (clash) {
      return {
        ok: false,
        code: "CONFLICT",
        message: `A category named "${label}" already exists.`,
      };
    }
    await db.radarCategory.update({
      where: { id: a.id },
      data: { label, description, color: a.color },
      select: { id: true },
    });
    // The competitors' HydraDB documents carry the label: re-sync them.
    await touchCompetitorsInCategories([a.id]);
    return { ok: true, id: row.id, slug: row.slug, label, created: false };
  }

  const count = await db.radarCategory.count();
  if (count >= CATEGORY_MAX) {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: `At most ${CATEGORY_MAX} categories.`,
    };
  }
  const slug = competitorSlugFromName(label);
  try {
    const created = await db.radarCategory.create({
      data: {
        slug,
        label,
        description,
        color: a.color,
        createdByEmail: a.actorEmail,
      },
      select: { id: true, slug: true, label: true },
    });
    return { ok: true, ...created, created: true };
  } catch (error) {
    if (error instanceof Error && isUniqueViolation(error)) {
      return {
        ok: false,
        code: "CONFLICT",
        message: `A category named "${label}" already exists.`,
      };
    }
    throw error;
  }
}

export async function deleteCategory(
  id: string,
): Promise<{ ok: true; label: string } | { ok: false; code: "NOT_FOUND"; message: string }> {
  const row = await db.radarCategory.findUnique({
    where: { id },
    select: { id: true, label: true },
  });
  if (!row) {
    return { ok: false, code: "NOT_FOUND", message: "Category not found." };
  }
  await touchCompetitorsInCategories([id]);
  await db.radarCompetitorCategory.deleteMany({ where: { categoryId: id } });
  await db.radarCategory.delete({ where: { id }, select: { id: true } });
  return { ok: true, label: row.label };
}

// Replaces a competitor's categories. Unknown ids are dropped. Returns
// whether anything changed; the competitor's updatedAt is bumped so the
// HydraDB mirror re-renders its document.
export async function setCompetitorCategories(
  competitorId: string,
  categoryIds: readonly string[],
): Promise<boolean> {
  const wanted = new Set(
    (
      await db.radarCategory.findMany({
        where: { id: { in: [...new Set(categoryIds)] } },
        select: { id: true },
      })
    ).map((c) => c.id),
  );
  const current = new Set(
    (
      await db.radarCompetitorCategory.findMany({
        where: { competitorId },
        select: { categoryId: true },
      })
    ).map((c) => c.categoryId),
  );
  const toAdd = [...wanted].filter((id) => !current.has(id));
  const toRemove = [...current].filter((id) => !wanted.has(id));
  if (toAdd.length === 0 && toRemove.length === 0) return false;
  if (toRemove.length > 0) {
    await db.radarCompetitorCategory.deleteMany({
      where: { competitorId, categoryId: { in: toRemove } },
    });
  }
  if (toAdd.length > 0) {
    await db.radarCompetitorCategory.createMany({
      data: toAdd.map((categoryId) => ({ competitorId, categoryId })),
      skipDuplicates: true,
    });
  }
  await db.radarCompetitor.updateMany({
    where: { id: competitorId },
    data: { updatedAt: new Date() },
  });
  return true;
}

async function touchCompetitorsInCategories(
  categoryIds: readonly string[],
): Promise<void> {
  const links = await db.radarCompetitorCategory.findMany({
    where: { categoryId: { in: [...categoryIds] } },
    select: { competitorId: true },
  });
  const ids = [...new Set(links.map((l) => l.competitorId))];
  if (ids.length === 0) return;
  await db.radarCompetitor.updateMany({
    where: { id: { in: ids } },
    data: { updatedAt: new Date() },
  });
}

export async function listCategories(): Promise<
  Array<CategoryRef & { description: string | null; competitorCount: number }>
> {
  const [rows, links] = await Promise.all([
    db.radarCategory.findMany({
      select: { ...CATEGORY_SELECT, description: true },
      orderBy: { label: "asc" },
    }),
    db.radarCompetitorCategory.findMany({ select: { categoryId: true } }),
  ]);
  const counts = new Map<string, number>();
  for (const l of links) counts.set(l.categoryId, (counts.get(l.categoryId) ?? 0) + 1);
  return rows.map((r) => ({
    ...toRef(r),
    description: r.description,
    competitorCount: counts.get(r.id) ?? 0,
  }));
}

// competitorId -> its categories (label order), for the given competitors
// or every competitor.
export async function categoriesByCompetitor(
  competitorIds?: readonly string[],
): Promise<Map<string, CategoryRef[]>> {
  const links = await db.radarCompetitorCategory.findMany({
    where: competitorIds ? { competitorId: { in: [...competitorIds] } } : {},
    select: { competitorId: true, categoryId: true },
  });
  const out = new Map<string, CategoryRef[]>();
  if (links.length === 0) return out;
  const categories = new Map(
    (
      await db.radarCategory.findMany({
        where: { id: { in: [...new Set(links.map((l) => l.categoryId))] } },
        select: CATEGORY_SELECT,
      })
    ).map((c) => [c.id, toRef(c)]),
  );
  for (const l of links) {
    const category = categories.get(l.categoryId);
    if (!category) continue;
    const list = out.get(l.competitorId) ?? [];
    list.push(category);
    out.set(l.competitorId, list);
  }
  for (const list of out.values()) {
    list.sort((a, b) => a.label.localeCompare(b.label));
  }
  return out;
}

// The slugs of the competitors in a category (the queue filter works on
// competitor slugs); null when the category does not exist.
export async function competitorSlugsInCategory(
  categorySlug: string,
): Promise<string[] | null> {
  const category = await db.radarCategory.findUnique({
    where: { slug: categorySlug },
    select: { id: true },
  });
  if (!category) return null;
  const links = await db.radarCompetitorCategory.findMany({
    where: { categoryId: category.id },
    select: { competitorId: true },
  });
  if (links.length === 0) return [];
  const competitors = await db.radarCompetitor.findMany({
    where: { id: { in: links.map((l) => l.competitorId) } },
    select: { slug: true },
  });
  return competitors.map((c) => c.slug);
}
