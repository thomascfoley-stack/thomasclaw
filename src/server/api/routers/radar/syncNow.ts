import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import { requestRadarTick } from "~/server/radar/dispatch";
import {
  RADAR_NOT_CONFIGURED_MESSAGE,
  isRadarConfigured,
} from "~/server/radar/runtime";
import { syncNowInput } from "./syncNow.schema";

// "Sync now": a self-dispatched tick that polls every live Apify run
// regardless of lastPolledAt (the backstop for lost webhooks), then advances,
// finalizes and publishes whatever is ready.
export const syncNow = radarProcedure.input(syncNowInput).mutation(async () => {
  if (!isRadarConfigured()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: RADAR_NOT_CONFIGURED_MESSAGE,
    });
  }
  const dispatched = await requestRadarTick({
    delaySec: 0,
    reason: "sync",
    pollAll: true,
  });
  return { dispatched };
});
