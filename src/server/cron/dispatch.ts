import { env } from "~/env";
import { db } from "~/server/clients/db";
import { selfUrl } from "~/server/clients/self-url";
import { isQstashEnabled } from "~/server/clients/qstash";
import { isWorkerQueueEnabled } from "~/server/clients/job-queue";
import { computeNextRunSafe } from "~/server/api/routers/trustclaw/agent/tools/cron-utils";

// One claimed job waiting its turn. scheduledFor is the occurrence the sweep
// claimed it for (see sweepLookaheadMs).
export interface QueuedCronJob {
  jobId: string;
  scheduledFor?: string;
}

const DISPATCH_TIMEOUT_MS = 15_000;

// On Vercel without QStash or the worker, the only scheduler is the daily
// cron in vercel.json. A job due later that day was skipped until the next
// sweep, which ran it a day late (a weekday job landed on Saturday and missed
// Monday). There, the sweep takes every job due before the next sweep.
const DAILY_SWEEP_LOOKAHEAD_MS = 23 * 60 * 60 * 1000;

export function sweepLookaheadMs(): number {
  return env.VERCEL_PROJECT_PRODUCTION_URL &&
    !isQstashEnabled() &&
    !isWorkerQueueEnabled()
    ? DAILY_SWEEP_LOOKAHEAD_MS
    : 0;
}

// The next fire after a run. A run claimed ahead of its time must not land on
// the occurrence it just covered.
export function nextRunAfterRun(
  expression: string,
  timezone: string,
  scheduledFor: Date | null,
): Date | null {
  const from =
    scheduledFor && scheduledFor.getTime() > Date.now() ? scheduledFor : null;
  return computeNextRunSafe(expression, timezone, from ?? undefined);
}

// Starts the first job of an account's queue; the rest ride along and each
// run starts the next when its chain ends. Jobs of one account run one at a
// time: they share one conversation and one model key, and a burst of them
// hit the provider's rate limit together and all failed. Every queued job is
// already locked under invocationId. A job that can't be started is released
// and re-armed so it isn't stranded until the stale-lock reclaim.
export async function dispatchCronQueue(
  queue: QueuedCronJob[],
  invocationId: string,
  nowOverride?: string,
): Promise<boolean> {
  for (let i = 0; i < queue.length; i++) {
    const head = queue[i]!;
    // Fresh stamp: a job that waited behind a long run keeps a live lock.
    let restamped = { count: 0 };
    try {
      restamped = await db.cronJob.updateMany({
        where: { id: head.jobId, lockedBy: invocationId },
        data: { lockedAt: new Date() },
      });
    } catch (error) {
      console.error(
        `[cron/dispatch] lock refresh failed for ${head.jobId}:`,
        error,
      );
    }
    // Paused, deleted or reclaimed while it waited - not ours any more.
    if (restamped.count === 0) continue;
    try {
      const res = await fetch(selfUrl("/api/cron/trustclaw/execute"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${env.CRON_SECRET}`,
        },
        body: JSON.stringify({
          jobId: head.jobId,
          invocationId,
          ...(nowOverride ? { nowOverride } : {}),
          ...(head.scheduledFor ? { scheduledFor: head.scheduledFor } : {}),
          queue: queue.slice(i + 1),
        }),
        signal: AbortSignal.timeout(DISPATCH_TIMEOUT_MS),
      });
      if (res.ok) return true;
      console.error(
        `[cron/dispatch] execute refused job ${head.jobId}: ${res.status}`,
      );
    } catch (error) {
      console.error(
        `[cron/dispatch] execute failed for job ${head.jobId}:`,
        error instanceof Error ? error.message : error,
      );
    }
    await releaseQueuedJob(head.jobId, invocationId);
  }
  return false;
}

async function releaseQueuedJob(
  jobId: string,
  invocationId: string,
): Promise<void> {
  try {
    const job = await db.cronJob.findUnique({
      where: { id: jobId },
      select: { expression: true, timezone: true },
    });
    await db.cronJob.updateMany({
      where: { id: jobId, lockedBy: invocationId },
      data: {
        lockedAt: null,
        lockedBy: null,
        nextRunAt: job
          ? computeNextRunSafe(job.expression, job.timezone)
          : null,
      },
    });
  } catch (error) {
    console.error(`[cron/dispatch] releasing job ${jobId} failed:`, error);
  }
}
