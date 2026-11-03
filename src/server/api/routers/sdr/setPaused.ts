import { sdrProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { getSdrLanes, getSdrSettings } from "~/server/sdr/settings";
import { setPausedInput } from "./setPaused.schema";

// Pause or resume the whole SDR or one lane. A pause stops scheduled runs
// and any running scheduled run before its next batch of writes; resuming a
// lane clears its failure streak.
export const setPaused = sdrProcedure
  .input(setPausedInput)
  .mutation(async ({ ctx, input }) => {
    const by = ctx.session.user.email;
    if (!input.lane) {
      await getSdrSettings();
      await db.sdrSettings.update({
        where: { id: "singleton" },
        data: { paused: input.paused, updatedByEmail: by },
      });
      return { lane: null, paused: input.paused };
    }
    await getSdrLanes();
    await db.sdrLane.update({
      where: { lane: input.lane },
      data: input.paused
        ? { paused: true, pausedReason: "operator", updatedByEmail: by }
        : {
            paused: false,
            pausedReason: null,
            consecutiveFailures: 0,
            updatedByEmail: by,
          },
    });
    return { lane: input.lane, paused: input.paused };
  });
