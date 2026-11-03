import { TRPCError } from "@trpc/server";
import { sdrProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { SDR_TIMING } from "~/server/sdr/config";
import { requestSdrRun } from "~/server/sdr/schedule";
import { getSdrLanes } from "~/server/sdr/settings";
import { runLaneNowInput } from "./runLaneNow.schema";

export const runLaneNow = sdrProcedure
  .input(runLaneNowInput)
  .mutation(async ({ ctx, input }) => {
    await getSdrLanes();
    const lane = await db.sdrLane.findUnique({ where: { lane: input.lane } });
    if (
      lane?.lockedAt &&
      Date.now() - lane.lockedAt.getTime() < SDR_TIMING.laneLockStaleMs
    ) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "This lane is running now. Try again when it finishes.",
      });
    }
    const dispatched = await requestSdrRun({
      lane: input.lane,
      trigger: "manual",
      mode: input.mode,
      limitOverride: input.limitOverride ?? null,
      startedByEmail: ctx.session.user.email,
    });
    if (!dispatched) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message:
          "The run could not be started. Check CRON_SECRET and the app URL (NEXT_PUBLIC_APP_URL).",
      });
    }
    return { dispatched: true };
  });
