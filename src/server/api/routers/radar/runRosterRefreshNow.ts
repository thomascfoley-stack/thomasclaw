import { radarProcedure } from "~/server/api/trpc";
import { startRosterRefresh } from "./roster-refresh";
import { runRosterRefreshNowInput } from "./runRosterRefreshNow.schema";

// Manual roster refresh of every active competitor.
export const runRosterRefreshNow = radarProcedure
  .input(runRosterRefreshNowInput)
  .mutation(async ({ ctx }) =>
    startRosterRefresh({ requestedBy: ctx.session.user.email }),
  );
