import { after, NextResponse } from "next/server";
import { radarTickBodySchema } from "~/server/radar/dispatch";
import {
  authorizeCronRequest,
  authorizeMachinePost,
  parseJsonBody,
} from "~/server/radar/route-auth";
import { invocationDeadline, isRadarConfigured } from "~/server/radar/runtime";
import { runRadarTick } from "~/server/radar/tick";
import type { TickSource } from "~/server/radar/types";

// The Radar tick (docs/competitor-radar.md, section 1.3): reconcile, backstop
// and publish. POST is the self-dispatch target of requestRadarTick() (cron
// bearer, a fresh 300 s function) and the QStash 10-minute schedule (signed);
// GET is a manual/ops trigger with the cron bearer. Both ack 202 at once and
// run the tick in after(). Every tick step is idempotent and overlap-safe.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const MAX_DEPTH_HEADER = 100;

function errorMessage(error: Error | null): string {
  return error ? error.message : "non-Error thrown";
}

function readDepth(request: Request): number {
  const raw = request.headers.get("x-radar-tick-depth");
  if (!raw) return 0;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, MAX_DEPTH_HEADER);
}

function scheduleTick(a: {
  deadlineAt: number;
  source: TickSource;
  pollAll: boolean;
  depth: number;
}): void {
  after(async () => {
    try {
      await runRadarTick(a);
    } catch (error) {
      console.error(
        `[radar] tick failed source=${a.source}: ${errorMessage(error instanceof Error ? error : null)}`,
      );
    }
  });
}

export async function POST(request: Request) {
  const deadlineAt = invocationDeadline(Date.now());
  const rawBody = await request.text();
  const auth = await authorizeMachinePost(request, rawBody, "tick");
  if (!auth.ok) return auth.response;

  if (!isRadarConfigured()) {
    return NextResponse.json({ skipped: "not_configured" }, { status: 200 });
  }

  let source: TickSource;
  let pollAll = false;
  if (rawBody.trim() === "") {
    source = auth.via === "qstash" ? "qstash" : "manual";
  } else {
    const parsed = radarTickBodySchema.safeParse(parseJsonBody(rawBody));
    if (!parsed.success) {
      // A signed QStash delivery with a bad body never succeeds on retry:
      // ack it. A bearer caller gets a 400 to see its mistake.
      return NextResponse.json(
        { skipped: "bad_body" },
        { status: auth.via === "qstash" ? 200 : 400 },
      );
    }
    // QStash only ever sends our own '{"source":"qstash"}' body.
    source = auth.via === "qstash" ? "qstash" : parsed.data.source;
    // pollAll (poll every live run regardless of lastPolledAt) is honoured
    // only for the bearer self-dispatch (Sync now) and development.
    pollAll = auth.via !== "qstash" && parsed.data.pollAll === true;
  }

  scheduleTick({ deadlineAt, source, pollAll, depth: readDepth(request) });
  return NextResponse.json({ accepted: true }, { status: 202 });
}

export async function GET(request: Request) {
  const deadlineAt = invocationDeadline(Date.now());
  const auth = authorizeCronRequest(request);
  if (!auth.ok) return auth.response;

  if (!isRadarConfigured()) {
    return NextResponse.json({ skipped: "not_configured" }, { status: 200 });
  }

  scheduleTick({ deadlineAt, source: "manual", pollAll: false, depth: 0 });
  return NextResponse.json({ accepted: true }, { status: 202 });
}
