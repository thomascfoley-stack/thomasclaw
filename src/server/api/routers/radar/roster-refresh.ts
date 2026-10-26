import { TRPCError } from "@trpc/server";
import { after } from "next/server";
import { requestRadarTick } from "~/server/radar/dispatch";
import { startPendingRuns } from "~/server/radar/runs";
import {
  RADAR_NOT_CONFIGURED_MESSAGE,
  invocationDeadline,
  isRadarConfigured,
} from "~/server/radar/runtime";
import { startRosterScan, type StartScanResult } from "~/server/radar/scan";

// Starts a manual roster refresh (every active competitor, or the given
// ones) and gets its Apify runs going: a self-dispatched tick in a fresh
// function, or after() when no base URL is reachable. Skips (too_soon,
// scan_active, ...) are returned, not thrown.
export async function startRosterRefresh(a: {
  requestedBy: string;
  competitorIds?: readonly string[];
}): Promise<StartScanResult> {
  if (!isRadarConfigured()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: RADAR_NOT_CONFIGURED_MESSAGE,
    });
  }
  const deadlineAt = invocationDeadline(Date.now());
  const result = await startRosterScan({
    trigger: "manual",
    requestedBy: a.requestedBy,
    ...(a.competitorIds ? { competitorIds: a.competitorIds } : {}),
  });
  if (result.status !== "started") return result;
  const dispatched = await requestRadarTick({
    delaySec: 0,
    reason: "manual-roster",
  });
  if (!dispatched) {
    const scanId = result.scanId;
    const run = async () => {
      try {
        await startPendingRuns(scanId, { deadlineAt });
      } catch (error) {
        console.error(
          `[radar] startPendingRuns after manual roster failed scan=${scanId}: ${error instanceof Error ? error.message : "non-Error thrown"}`,
        );
      }
    };
    // after() needs a request scope; the agent can also run in the
    // standalone worker or a cron, where it throws. The next tick starts
    // anything this misses.
    try {
      after(run);
    } catch {
      void run();
    }
  }
  return result;
}
