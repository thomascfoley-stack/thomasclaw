import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { refreshCompetitorRosterInput } from "./refreshCompetitorRoster.schema";
import { startRosterRefresh } from "./roster-refresh";

// Roster scan scoped to one competitor ("Refresh roster" on its row).
export const refreshCompetitorRoster = radarProcedure
  .input(refreshCompetitorRosterInput)
  .mutation(async ({ ctx, input }) => {
    const competitor = await db.radarCompetitor.findUnique({
      where: { id: input.competitorId },
      select: { id: true, active: true },
    });
    if (!competitor) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Competitor not found." });
    }
    if (!competitor.active) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Resume the competitor before refreshing its roster.",
      });
    }
    return startRosterRefresh({
      requestedBy: ctx.session.user.email,
      competitorIds: [competitor.id],
    });
  });
