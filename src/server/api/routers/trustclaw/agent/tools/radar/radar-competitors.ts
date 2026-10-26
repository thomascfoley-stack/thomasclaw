import { zodSchema } from "ai";
import type { Tool } from "ai";
import { db } from "~/server/clients/db";
import { categoriesByCompetitor } from "~/server/radar/categories";
import { getRadarSettings, monitoredRolesOf } from "~/server/radar/settings";
import {
  radarCompetitorsSchema,
  type RadarCompetitorsInput,
} from "./radar-competitors.schema";

// The competitors Radar tracks, with their categories and roster state.
export function createRadarCompetitorsTool(): Tool<
  RadarCompetitorsInput,
  Record<string, unknown>
> {
  return {
    description:
      "List the competitors Radar tracks: name, LinkedIn page, categories (e.g. Memory Company, Graph Database), how many sales-facing reps are tracked and scanned, and when the roster was last refreshed. Read it before adding a competitor or answering which competitors are tracked.",
    inputSchema: zodSchema(radarCompetitorsSchema),
    execute: async ({ includePaused }) => {
      const [settings, competitors, reps] = await Promise.all([
        getRadarSettings(),
        db.radarCompetitor.findMany({
          where: includePaused ? {} : { active: true },
          orderBy: { name: "asc" },
          select: {
            id: true,
            slug: true,
            name: true,
            linkedinUrl: true,
            aliases: true,
            active: true,
            notes: true,
            rosterRefreshedAt: true,
          },
        }),
        db.radarRep.findMany({
          where: { status: "active" },
          select: { competitorId: true, role: true, pinned: true, isCeo: true },
        }),
      ]);
      const categories = await categoriesByCompetitor(
        competitors.map((c) => c.id),
      );
      const monitoredRoles: readonly string[] = monitoredRolesOf(settings);
      return {
        competitors: competitors.map((c) => {
          const mine = reps.filter((r) => r.competitorId === c.id);
          return {
            competitorId: c.id,
            name: c.name,
            linkedinUrl: c.linkedinUrl,
            aliases: c.aliases,
            categories: (categories.get(c.id) ?? []).map((cat) => cat.label),
            paused: !c.active,
            notes: c.notes,
            activeReps: mine.length,
            scannedReps: c.active
              ? mine.filter(
                  (r) =>
                    r.pinned ||
                    (r.role !== null && monitoredRoles.includes(r.role)),
                ).length
              : 0,
            ceos: mine.filter((r) => r.isCeo).length,
            rosterRefreshedAt: c.rosterRefreshedAt?.toISOString() ?? null,
          };
        }),
      };
    },
  };
}
