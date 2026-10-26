import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import { setCompetitorCategories } from "~/server/radar/categories";
import { addCompetitor as addCompetitorRow } from "~/server/radar/competitors";
import { scheduleRadarHydraSync } from "~/server/radar/hydra-sync";
import { recordActivityForUser } from "../trustclaw/activity-memory";
import { addCompetitorInput } from "./addCompetitor.schema";
import { startRosterRefresh } from "./roster-refresh";

// "Add competitor" (docs/radar-competitors-plan.md C2): one row, then a
// roster scan scoped to it so its reps are found within minutes. A paused
// competitor with the same LinkedIn page is resumed instead of duplicated.
// The scan's skips (another scan running, budget) are returned, not thrown:
// the row exists either way and the next weekly roster covers it.
export const addCompetitor = radarProcedure
  .input(addCompetitorInput)
  .mutation(async ({ ctx, input }) => {
    const result = await addCompetitorRow({
      linkedinUrl: input.linkedinUrl,
      name: input.name ?? null,
      aliases: input.aliases,
      notes: input.notes ?? null,
      source: "manual",
      actorEmail: ctx.session.user.email,
    });
    if (!result.ok) {
      throw new TRPCError({ code: result.code, message: result.message });
    }
    // A resumed competitor keeps its categories unless new ones are picked.
    if (input.categoryIds.length > 0) {
      await setCompetitorCategories(result.id, input.categoryIds);
    }
    recordActivityForUser(ctx.session.user.id, {
      kind: "radar",
      title:
        result.kind === "resumed"
          ? `Resumed Radar competitor ${result.name}`
          : `Added Radar competitor ${result.name}`,
      text: `${result.name} (${input.linkedinUrl}) is tracked by Competitor Radar.`,
      key: `radar_competitor_${result.id}`,
    });
    scheduleRadarHydraSync();
    const roster = input.refreshRoster
      ? await startRosterRefresh({
          requestedBy: ctx.session.user.email,
          competitorIds: [result.id],
        })
      : null;
    return {
      id: result.id,
      slug: result.slug,
      name: result.name,
      kind: result.kind,
      roster,
    };
  });
