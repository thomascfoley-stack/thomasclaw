import { after, NextResponse } from "next/server";
import { requestRadarTick } from "~/server/radar/dispatch";
import {
  authorizeApifyWebhook,
  parseJsonBody,
} from "~/server/radar/route-auth";
import { invocationDeadline, isRadarConfigured } from "~/server/radar/runtime";
import {
  handleApifyWebhook,
  processApifyRun,
  type WebhookResult,
} from "~/server/radar/runs";
import { apifyWebhookPayloadSchema } from "~/server/radar/types";

// Apify ad-hoc webhook target (docs/competitor-radar.md, section 3.4).
// Authenticated by RADAR_APIFY_WEBHOOK_SECRET (X-Radar-Webhook-Secret header
// from headersTemplate, or ?s= under the "query" fallback). Acks fast and
// ingests in after(). The payload's status and datasetId are never trusted:
// processApifyRun re-reads the run from Apify with our own token.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Our payloadTemplate renders to ~250 bytes; anything far larger is not ours.
const MAX_BODY_CHARS = 8_192;

function errorMessage(error: Error | null): string {
  return error ? error.message : "non-Error thrown";
}

export async function POST(request: Request) {
  const deadlineAt = invocationDeadline(Date.now());
  const auth = authorizeApifyWebhook(request);
  if (!auth.ok) return auth.response;

  if (!isRadarConfigured()) {
    // Without APIFY_TOKEN the run can't be read; a 503 lets Apify retry
    // later, and the tick's poll backstop covers it once the token is set.
    return new Response("Radar is not configured", { status: 503 });
  }

  const rawBody = await request.text();
  const parsed =
    rawBody.length > MAX_BODY_CHARS
      ? null
      : apifyWebhookPayloadSchema.safeParse(parseJsonBody(rawBody));
  if (
    !parsed?.success ||
    (!parsed.data.radarRunId && !parsed.data.apifyRunId)
  ) {
    // A malformed body would never succeed on retry.
    return NextResponse.json({ skipped: "bad_body" }, { status: 200 });
  }

  let result: WebhookResult;
  try {
    result = await handleApifyWebhook(parsed.data);
  } catch (error) {
    // Transient (database) failure: a 5xx makes Apify retry the delivery.
    console.error(
      `[radar] apify webhook failed: ${errorMessage(error instanceof Error ? error : null)}`,
    );
    return NextResponse.json({ error: "webhook_failed" }, { status: 500 });
  }

  if (!result.accepted) {
    if (result.reason === "run_mismatch") {
      console.warn(
        `[radar] apify webhook run mismatch radarRunId=${parsed.data.radarRunId ?? "-"} apifyRunId=${parsed.data.apifyRunId ?? "-"}`,
      );
    }
    return NextResponse.json({ skipped: result.reason }, { status: 200 });
  }

  const radarRunId = result.radarRunId;
  after(async () => {
    try {
      await processApifyRun(radarRunId, { source: "webhook", deadlineAt });
    } catch (error) {
      console.error(
        `[radar] processApifyRun failed run=${radarRunId}: ${errorMessage(error instanceof Error ? error : null)}`,
      );
    }
    try {
      await requestRadarTick({ delaySec: 0, reason: `webhook:${radarRunId}` });
    } catch (error) {
      console.error(
        `[radar] requestRadarTick after webhook failed run=${radarRunId}: ${errorMessage(error instanceof Error ? error : null)}`,
      );
    }
  });

  return NextResponse.json({ accepted: true, radarRunId }, { status: 200 });
}
