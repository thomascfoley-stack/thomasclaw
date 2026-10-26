import { zodSchema } from "ai";
import type { Tool } from "ai";
import { TRPCError } from "@trpc/server";
import { startRosterRefresh } from "~/server/api/routers/radar/roster-refresh";
import {
  listCategories,
  setCompetitorCategories,
  upsertCategory,
} from "~/server/radar/categories";
import { addCompetitor, updateCompetitor } from "~/server/radar/competitors";
import { scheduleRadarHydraSync } from "~/server/radar/hydra-sync";
import { recordActivityForUser } from "../../../activity-memory";
import type { RadarToolActor } from "./actor";
import {
  radarAddCompetitorSchema,
  type RadarAddCompetitorInput,
} from "./radar-add-competitor.schema";

// Category labels -> ids, creating the ones that do not exist yet
// (case-insensitive match on the label).
async function categoryIdsFor(
  labels: readonly string[],
  actorEmail: string,
): Promise<{ ids: string[]; created: string[] }> {
  const existing = await listCategories();
  const ids: string[] = [];
  const created: string[] = [];
  for (const raw of labels) {
    const label = raw.replace(/\s+/g, " ").trim();
    if (!label) continue;
    const match = existing.find(
      (c) => c.label.toLowerCase() === label.toLowerCase(),
    );
    if (match) {
      ids.push(match.id);
      continue;
    }
    const res = await upsertCategory({
      id: null,
      label,
      description: null,
      color: null,
      actorEmail,
    });
    if (res.ok) {
      ids.push(res.id);
      created.push(res.label);
      existing.push({
        id: res.id,
        slug: res.slug,
        label: res.label,
        color: null,
        description: null,
        competitorCount: 0,
      });
    }
  }
  return { ids: [...new Set(ids)], created };
}

// Add a competitor (one row, then a roster scan scoped to it) or update one
// (docs/radar-competitors-plan.md C3). People discovery is never done by the
// model: the scan finds the reps.
export function createRadarAddCompetitorTool(
  actor: RadarToolActor,
): Tool<RadarAddCompetitorInput, Record<string, unknown>> {
  return {
    description:
      "Add a competitor to Radar by its LinkedIn company page URL, or update a tracked one (name, aliases, categories, notes). Adding starts a roster scan that finds the competitor's AEs, SDRs, sales leaders, solutions engineers and CEO within minutes; this tool never scrapes LinkedIn itself. Categories are labels like \"Memory Company\" or \"Graph Database\" (created when new). Confirm the company page with the user when more than one LinkedIn page could be the company.",
    inputSchema: zodSchema(radarAddCompetitorSchema),
    execute: async (input) => {
      if (input.competitorId) {
        const result = await updateCompetitor(input.competitorId, {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.aliases !== undefined ? { aliases: input.aliases } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        });
        if (!result.ok) return { error: result.message };
        let categoriesCreated: string[] = [];
        let categoriesChanged = false;
        if (input.categories !== undefined) {
          const cats = await categoryIdsFor(input.categories, actor.email);
          categoriesCreated = cats.created;
          categoriesChanged = await setCompetitorCategories(result.id, cats.ids);
        }
        if (result.changed || categoriesChanged) {
          recordActivityForUser(actor.userId, {
            kind: "radar",
            title: `Edited Radar competitor ${result.name} (via chat)`,
            key: `radar_competitor_${result.id}`,
          });
          scheduleRadarHydraSync();
        }
        return {
          competitorId: result.id,
          name: result.name,
          updated: result.changed || categoriesChanged,
          categoriesCreated,
        };
      }

      if (!input.linkedinCompanyUrl) {
        return {
          error:
            "linkedinCompanyUrl is required to add a competitor (or pass competitorId to update one).",
        };
      }
      const result = await addCompetitor({
        linkedinUrl: input.linkedinCompanyUrl,
        name: input.name ?? null,
        aliases: input.aliases ?? [],
        notes: input.notes ?? null,
        source: "agent",
        actorEmail: actor.email,
      });
      if (!result.ok) return { error: result.message };
      const cats = input.categories
        ? await categoryIdsFor(input.categories, actor.email)
        : { ids: [], created: [] };
      // Omitted categories mean "unspecified": a resumed competitor keeps
      // the ones it had.
      if (input.categories !== undefined) {
        await setCompetitorCategories(result.id, cats.ids);
      }
      recordActivityForUser(actor.userId, {
        kind: "radar",
        title: `${result.kind === "resumed" ? "Resumed" : "Added"} Radar competitor ${result.name} (via chat)`,
        text: `${result.name} (${input.linkedinCompanyUrl}) is tracked by Competitor Radar.`,
        key: `radar_competitor_${result.id}`,
      });
      scheduleRadarHydraSync();

      let roster: Record<string, unknown>;
      try {
        const started = await startRosterRefresh({
          requestedBy: actor.email,
          competitorIds: [result.id],
        });
        roster =
          started.status === "started"
            ? {
                status: "started",
                note: "Finding its sales-facing people now; they appear in the Reps view and the Slack roster digest in 5 to 20 minutes. Zero people found usually means the wrong LinkedIn page.",
              }
            : { status: "skipped", reason: started.reason, message: started.message };
      } catch (error) {
        roster = {
          status: "skipped",
          message:
            error instanceof TRPCError
              ? error.message
              : "Could not start the roster scan.",
        };
      }
      return {
        competitorId: result.id,
        name: result.name,
        kind: result.kind,
        categoriesCreated: cats.created,
        roster,
      };
    },
  };
}
