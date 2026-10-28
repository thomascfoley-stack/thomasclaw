import "server-only";
import { TRPCError } from "@trpc/server";
import { env } from "~/env";
import { db } from "~/server/clients/db";
import { selfUrl } from "~/server/clients/self-url";

const LOCK_TIMEOUT_MS = 10 * 60 * 1000;

// Runs a job now, the way the Settings page does: an atomic claim with the
// same lock the schedulers use (so a manual run never overlaps a scheduled
// one), then the execute route, which ACKs fast and runs in the background
// under its own duration ceiling. Paused jobs stay runnable.
export async function dispatchCronJobNow(jobId: string): Promise<void> {
  const now = new Date();
  const invocationId = crypto.randomUUID();
  const staleBefore = new Date(now.getTime() - LOCK_TIMEOUT_MS);
  const claimed = await db.cronJob.updateMany({
    where: {
      id: jobId,
      OR: [{ lockedAt: null }, { lockedAt: { lt: staleBefore } }],
    },
    data: { lockedAt: now, lockedBy: invocationId },
  });
  if (claimed.count === 0) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "This task is already running. Try again in a moment.",
    });
  }
  try {
    const res = await fetch(selfUrl("/api/cron/trustclaw/execute"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.CRON_SECRET}`,
      },
      body: JSON.stringify({ jobId, invocationId, trigger: "manual" }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`execute dispatch returned ${res.status}`);
  } catch (error) {
    // Fenced release so a failed dispatch doesn't leave the job locked for
    // the full stale-lock window.
    await db.cronJob
      .updateMany({
        where: { id: jobId, lockedBy: invocationId },
        data: { lockedAt: null, lockedBy: null },
      })
      .catch(() => undefined);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: `Couldn't start the run: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
}
