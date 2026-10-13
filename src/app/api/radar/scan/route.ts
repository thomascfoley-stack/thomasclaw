import { after, NextResponse } from "next/server";
import {
  authorizeCronRequest,
  authorizeMachinePost,
} from "~/server/radar/route-auth";
import { invocationDeadline, isRadarConfigured } from "~/server/radar/runtime";
import { startActivityScan, type StartScanResult } from "~/server/radar/scan";
import { startPendingRuns } from "~/server/radar/runs";
import { runRadarTick } from "~/server/radar/tick";
import { ensureRadarSchedules } from "~/server/radar/schedules";
import type { ScanTrigger, TickSource } from "~/server/radar/types";

// Daily activity scan at 07:00 PT, on scan days only (docs/competitor-radar.md,
// sections 1.2 and 3.2). GET = Vercel Cron ("0 14 * * *" UTC = 7am PDT / 6am
// PST; Hobby fires anywhere within the hour, which the PT-date slot key
// absorbs). POST = QStash schedule (signed, 07:00 PT) or a manual bearer call.
// On a PT weekday not in RadarSettings.scanDays a scheduled call skips with
// "not_scan_day" (no scan row, no Apify run). The response is fast: the scan
// row and its run rows are written in one transaction, then the Apify starts
// and a tick run in after(). Skips are 200 so neither scheduler retries.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Logs carry the error message only (never tokens, secrets or bodies).
function errorMessage(error: Error | null): string {
  return error ? error.message : "non-Error thrown";
}

async function startScan(
  trigger: ScanTrigger,
  source: TickSource,
  deadlineAt: number,
): Promise<Response> {
  let result: StartScanResult;
  try {
    result = await startActivityScan({ trigger });
  } catch (error) {
    // The scan transaction failed, so nothing was written; the next trigger
    // retries the same slot.
    console.error(
      `[radar] activity scan start failed trigger=${trigger}: ${errorMessage(error instanceof Error ? error : null)}`,
    );
    return NextResponse.json(
      { status: "error", error: "scan_start_failed" },
      { status: 500 },
    );
  }

  // Fail closed: without APIFY_TOKEN nothing downstream can work.
  if (isRadarConfigured()) {
    after(async () => {
      if (result.status === "started") {
        try {
          await startPendingRuns(result.scanId, { deadlineAt });
        } catch (error) {
          console.error(
            `[radar] startPendingRuns failed scan=${result.scanId}: ${errorMessage(error instanceof Error ? error : null)}`,
          );
        }
      }
      try {
        await runRadarTick({ deadlineAt, source });
      } catch (error) {
        console.error(
          `[radar] tick after scan route failed: ${errorMessage(error instanceof Error ? error : null)}`,
        );
      }
      try {
        await ensureRadarSchedules();
      } catch (error) {
        console.error(
          `[radar] ensureRadarSchedules failed: ${errorMessage(error instanceof Error ? error : null)}`,
        );
      }
    });
  }

  return NextResponse.json(result);
}

export async function GET(request: Request) {
  const deadlineAt = invocationDeadline(Date.now());
  const auth = authorizeCronRequest(request);
  if (!auth.ok) return auth.response;
  return startScan("cron", "cron", deadlineAt);
}

export async function POST(request: Request) {
  const deadlineAt = invocationDeadline(Date.now());
  const rawBody = await request.text();
  const auth = await authorizeMachinePost(request, rawBody, "scan");
  if (!auth.ok) return auth.response;
  return auth.via === "qstash"
    ? startScan("qstash", "qstash", deadlineAt)
    : startScan("manual", "manual", deadlineAt);
}
