import { after, NextResponse } from "next/server";
import {
  authorizeCronRequest,
  authorizeMachinePost,
} from "~/server/radar/route-auth";
import { invocationDeadline, isRadarConfigured } from "~/server/radar/runtime";
import { startRosterScan, type StartScanResult } from "~/server/radar/scan";
import { startPendingRuns } from "~/server/radar/runs";
import { runRadarTick } from "~/server/radar/tick";
import { ensureRadarSchedules } from "~/server/radar/schedules";
import type { ScanTrigger, TickSource } from "~/server/radar/types";

// Weekly roster refresh (docs/competitor-radar.md, sections 1.4 and 3.12).
// GET = Vercel Cron ("0 13 * * 1" UTC = Monday 6am PDT / 5am PST; Hobby fires
// anywhere within the hour, which the PT ISO-week slot key absorbs). POST =
// QStash schedule (signed) or a manual bearer call. The scan row and its run
// rows are written in one transaction; the Apify starts and a tick run in
// after(). Skips are 200 so neither scheduler retries.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Logs carry the error message only (never tokens, secrets or bodies).
function errorMessage(error: Error | null): string {
  return error ? error.message : "non-Error thrown";
}

async function startRoster(
  trigger: ScanTrigger,
  source: TickSource,
  deadlineAt: number,
): Promise<Response> {
  let result: StartScanResult;
  try {
    result = await startRosterScan({ trigger });
  } catch (error) {
    // The scan transaction failed, so nothing was written; the next trigger
    // retries the same slot.
    console.error(
      `[radar] roster scan start failed trigger=${trigger}: ${errorMessage(error instanceof Error ? error : null)}`,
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
          `[radar] tick after roster route failed: ${errorMessage(error instanceof Error ? error : null)}`,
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
  return startRoster("cron", "cron", deadlineAt);
}

export async function POST(request: Request) {
  const deadlineAt = invocationDeadline(Date.now());
  const rawBody = await request.text();
  const auth = await authorizeMachinePost(request, rawBody, "roster");
  if (!auth.ok) return auth.response;
  return auth.via === "qstash"
    ? startRoster("qstash", "qstash", deadlineAt)
    : startRoster("manual", "manual", deadlineAt);
}
