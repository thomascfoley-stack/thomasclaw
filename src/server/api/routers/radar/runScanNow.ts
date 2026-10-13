import { TRPCError } from "@trpc/server";
import { after } from "next/server";
import { radarProcedure } from "~/server/api/trpc";
import { requestRadarTick } from "~/server/radar/dispatch";
import { startPendingRuns } from "~/server/radar/runs";
import {
  RADAR_NOT_CONFIGURED_MESSAGE,
  invocationDeadline,
  isRadarConfigured,
} from "~/server/radar/runtime";
import { startActivityScan } from "~/server/radar/scan";
import { runScanNowInput } from "./runScanNow.schema";

// Manual activity scan. The scan and run rows are written in one transaction;
// the Apify runs are started by a self-dispatched tick in a fresh function.
// Skips (too_soon, scan_active, ...) are returned, not thrown.
export const runScanNow = radarProcedure
  .input(runScanNowInput)
  .mutation(async ({ ctx }) => {
    if (!isRadarConfigured()) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: RADAR_NOT_CONFIGURED_MESSAGE,
      });
    }
    const deadlineAt = invocationDeadline(Date.now());
    const result = await startActivityScan({
      trigger: "manual",
      requestedBy: ctx.session.user.email,
    });
    const dispatched = await requestRadarTick({
      delaySec: 0,
      reason: "manual-scan",
    });
    if (result.status === "started" && !dispatched) {
      // No reachable base URL: start the runs after the response instead.
      // Anything left pending is picked up by the next tick.
      const scanId = result.scanId;
      after(async () => {
        try {
          await startPendingRuns(scanId, { deadlineAt });
        } catch (error) {
          console.error(
            `[radar] startPendingRuns after manual scan failed scan=${scanId}: ${error instanceof Error ? error.message : "non-Error thrown"}`,
          );
        }
      });
    }
    return result;
  });
