import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import { setCompetitorCategories } from "~/server/radar/categories";
import { updateCompetitor as updateCompetitorRow } from "~/server/radar/competitors";
import { scheduleRadarHydraSync } from "~/server/radar/hydra-sync";
import { recordActivityForUser } from "../trustclaw/activity-memory";
import { updateCompetitorInput } from "./updateCompetitor.schema";

// Name, aliases and notes. Aliases feed matchCompetitor (colleague and
// competitor-author detection), so they take effect at the next scan.
export const updateCompetitor = radarProcedure
  .input(updateCompetitorInput)
  .mutation(async ({ ctx, input }) => {
    const result = await updateCompetitorRow(input.competitorId, {
      name: input.name,
      aliases: input.aliases,
      notes: input.notes,
    });
    if (!result.ok) {
      throw new TRPCError({ code: result.code, message: result.message });
    }
    const categoriesChanged = await setCompetitorCategories(
      result.id,
      input.categoryIds,
    );
    if (result.changed || categoriesChanged) {
      recordActivityForUser(ctx.session.user.id, {
        kind: "radar",
        title: `Edited Radar competitor ${result.name}`,
        key: `radar_competitor_${result.id}`,
      });
      scheduleRadarHydraSync();
    }
    return { id: result.id, slug: result.slug, name: result.name };
  });
