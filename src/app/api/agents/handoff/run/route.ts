import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { z } from "zod";
import { env } from "~/env";
import { MAX_RUN_SEGMENTS } from "~/server/api/routers/trustclaw/agent/run-segments";
import { startHandoffSegment } from "~/server/api/routers/trustclaw/agent/handoff/run-handoff";

// Same ceiling as /api/chat: each segment ends well inside it.
export const maxDuration = 300;

const runBody = z.object({
  handoffId: z.string().min(1),
  segment: z.number().int().min(1).max(MAX_RUN_SEGMENTS),
  // The previous segment's run claim; absent on the first segment.
  claimedAt: z.string().datetime().optional(),
  memoryOff: z.boolean().optional(),
});

// Constant-time compare so the bearer check can't leak CRON_SECRET via timing.
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

// One segment of a delegated run (delegate_to_agent), called server-to-
// server by the tool and then by each segment for the next. Answers as soon
// as it holds the receiving agent's run slot; the work runs in after().
export async function POST(request: Request) {
  const invocationStartedAt = Date.now();
  // Always bearer-gated, dev included: only our own server calls this.
  if (!env.CRON_SECRET) {
    return new Response("Server misconfigured: CRON_SECRET missing", {
      status: 503,
    });
  }
  const authorization = request.headers.get("authorization") ?? "";
  if (!safeEqual(authorization, `Bearer ${env.CRON_SECRET}`)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const body = runBody.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return new Response("Invalid request body", { status: 400 });
  }

  const start = await startHandoffSegment(body.data, invocationStartedAt);
  switch (start.kind) {
    case "not_found":
      return new Response("Handoff not found", { status: 404 });
    case "closed":
      return Response.json({ started: false });
    case "taken":
      return new Response("Segment already started", { status: 409 });
    case "run":
      after(() =>
        start.run().catch((error: unknown) => {
          console.error(
            "[agents/handoff/run] segment failed",
            error instanceof Error ? error.message : error,
          );
        }),
      );
      return Response.json({ started: true }, { status: 202 });
  }
}
