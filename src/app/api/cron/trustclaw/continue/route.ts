import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { env } from "~/env";
import { db } from "~/server/clients/db";
import { continueCronJob, handOffCronLock } from "~/server/cron/run-single-job";
import { cronContinueInput } from "./route.schema";

// Same ceiling as /execute: each segment ends well inside it.
export const maxDuration = 300;

// Constant-time compare so the bearer check can't leak CRON_SECRET via timing.
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

// Next segment of a long scheduled run (see run-single-job.ts), called
// server-to-server by the segment before it. Answers as soon as it holds the
// job's lock; the agent work runs in after(), so the caller can wind down.
export async function POST(request: Request) {
  const invocationStartedAt = Date.now();
  // Always bearer-gated, dev included: only our own segments call this.
  if (!env.CRON_SECRET) {
    return new Response("Server misconfigured: CRON_SECRET missing", {
      status: 503,
    });
  }
  const authorization = request.headers.get("authorization") ?? "";
  if (!safeEqual(authorization, `Bearer ${env.CRON_SECRET}`)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const body = cronContinueInput.safeParse(await request.json());
  if (!body.success) {
    return new Response("Invalid request body", { status: 400 });
  }
  const { jobId, invocationId, runId, conversationId, segment } = body.data;

  const run = await db.cronRun.findFirst({
    where: { id: runId, jobId, status: "running" },
    select: { id: true },
  });
  if (!run) {
    return new Response("Run not found", { status: 404 });
  }

  const lockedAt = await handOffCronLock(
    jobId,
    invocationId,
    body.data.lockedAt ? new Date(body.data.lockedAt) : null,
  );
  if (!lockedAt) {
    return new Response("Run is no longer active", { status: 409 });
  }

  after(() =>
    continueCronJob({
      jobId,
      invocationId,
      runId,
      now: new Date(body.data.now),
      lockedAt,
      segment,
      conversationId,
      invocationStartedAt,
      scheduledFor: body.data.scheduledFor,
      queue: body.data.queue,
      calls: body.data.calls,
    }),
  );
  return Response.json({ continued: true }, { status: 202 });
}
