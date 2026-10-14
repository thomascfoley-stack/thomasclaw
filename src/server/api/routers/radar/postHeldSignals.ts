import { radarProcedure } from "~/server/api/trpc";
import { requestRadarTick } from "~/server/radar/dispatch";
import { releaseHeldSignals } from "~/server/radar/quality-maintenance";
import { postHeldSignalsInput } from "./postHeldSignals.schema";

// "Post held signals" (docs/competitor-radar.md 4.9): baseline rows (a
// rep's first scan, CEO-lead digs) are stored but never posted one by one.
// This releases the ones judged "signal", never posted and acted on within
// RADAR_QUALITY.republishMaxAgeDays to the normal publisher (claimed and
// sent at most once, like every digest).
export const postHeldSignals = radarProcedure
  .input(postHeldSignalsInput)
  .mutation(async () => {
    const released = await releaseHeldSignals({ now: new Date() });
    const dispatched =
      released > 0
        ? await requestRadarTick({ delaySec: 0, reason: "post-held" })
        : false;
    return { released, dispatched };
  });
