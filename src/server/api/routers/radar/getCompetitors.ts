import { radarProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { categoriesByCompetitor } from "~/server/radar/categories";
import { COMPETITOR_SOURCES } from "~/server/radar/competitors";
import { getRadarSettings, monitoredRolesOf } from "~/server/radar/settings";
import { member } from "./query-helpers";

// Every competitor, active ones first: the Settings → Competitors card, the
// competitor pickers and filters. Rep counts are read live (rosters are
// small).
export const getCompetitors = radarProcedure.query(async () => {
  const [settings, categories, competitors, reps] = await Promise.all([
    getRadarSettings(),
    categoriesByCompetitor(),
    db.radarCompetitor.findMany({
      select: {
        id: true,
        slug: true,
        name: true,
        linkedinUrl: true,
        linkedinUniversalName: true,
        aliases: true,
        active: true,
        source: true,
        addedByEmail: true,
        notes: true,
        pausedAt: true,
        pausedByEmail: true,
        rosterRefreshedAt: true,
        createdAt: true,
      },
    }),
    db.radarRep.findMany({
      where: { status: "active" },
      select: { competitorId: true, role: true, pinned: true },
    }),
  ]);
  const monitoredRoles: readonly string[] = monitoredRolesOf(settings);
  const activeByCompetitor = new Map<string, number>();
  const monitoredByCompetitor = new Map<string, number>();
  for (const rep of reps) {
    activeByCompetitor.set(
      rep.competitorId,
      (activeByCompetitor.get(rep.competitorId) ?? 0) + 1,
    );
    if (rep.pinned || (rep.role !== null && monitoredRoles.includes(rep.role))) {
      monitoredByCompetitor.set(
        rep.competitorId,
        (monitoredByCompetitor.get(rep.competitorId) ?? 0) + 1,
      );
    }
  }
  const activeScan = await db.radarScan.findFirst({
    where: {
      kind: "roster",
      status: { in: ["starting", "running", "enriching", "finalizing"] },
    },
    select: { id: true, competitorIds: true },
  });

  return {
    competitors: competitors
      .sort(
        (a, b) =>
          Number(b.active) - Number(a.active) || a.name.localeCompare(b.name),
      )
      .map((c) => ({
        id: c.id,
        slug: c.slug,
        name: c.name,
        linkedinUrl: c.linkedinUrl,
        linkedinUniversalName: c.linkedinUniversalName,
        aliases: c.aliases,
        active: c.active,
        source: member(COMPETITOR_SOURCES, c.source) ?? "manual",
        addedByEmail: c.addedByEmail,
        notes: c.notes,
        pausedAt: c.pausedAt,
        pausedByEmail: c.pausedByEmail,
        rosterRefreshedAt: c.rosterRefreshedAt,
        createdAt: c.createdAt,
        categories: categories.get(c.id) ?? [],
        activeReps: activeByCompetitor.get(c.id) ?? 0,
        monitoredReps: c.active ? (monitoredByCompetitor.get(c.id) ?? 0) : 0,
        // A roster scan covering this competitor is running right now.
        rosterRunning:
          activeScan !== null &&
          (activeScan.competitorIds.length === 0 ||
            activeScan.competitorIds.includes(c.id)),
      })),
    rosterScanActive: activeScan !== null,
  };
});
