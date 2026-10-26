import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import { setCompetitorActive as setCompetitorActiveRow } from "~/server/radar/competitors";
import { scheduleRadarHydraSync } from "~/server/radar/hydra-sync";
import { recordActivityForUser } from "../trustclaw/activity-memory";
import { setCompetitorActiveInput } from "./setCompetitorActive.schema";

// Pause (no roster or activity scans; reps, signals and history kept) or
// resume a competitor (docs/radar-competitors-plan.md C5).
export const setCompetitorActive = radarProcedure
  .input(setCompetitorActiveInput)
  .mutation(async ({ ctx, input }) => {
    const result = await setCompetitorActiveRow(
      input.competitorId,
      input.active,
      ctx.session.user.email,
    );
    if (!result.ok) {
      throw new TRPCError({ code: result.code, message: result.message });
    }
    if (result.changed) {
      recordActivityForUser(ctx.session.user.id, {
        kind: "radar",
        title: `${input.active ? "Resumed" : "Paused"} Radar competitor ${result.name}`,
        key: `radar_competitor_${result.id}`,
      });
      scheduleRadarHydraSync();
    }
    return { id: result.id, name: result.name, active: input.active };
  });
