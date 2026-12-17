import { env } from "~/env";
import { db } from "~/server/clients/db";
import { selfUrl } from "~/server/clients/self-url";
import { isOneTime } from "~/lib/cron-format";
import { computeNextRunSafe } from "~/server/api/routers/trustclaw/agent/tools/cron-utils";

// One claimed job waiting its turn. scheduledFor is the occurrence the sweep
// claimed it for.
export interface QueuedCronJob {
  jobId: string;
  scheduledFor?: string;
}

const DISPATCH_TIMEOUT_MS = 15_000;

// What Vercel answers once a chain of self-calls is about five long.
const LOOP_DETECTED = 508;

// Queued jobs are started by the first few calls of a chain only, so a job
// that turns out long still has calls left for its next segments.
export const LAST_CALL_TO_START = 4;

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

// The next fire for a job that was claimed but couldn't be started: its next
// occurrence. A one-time task has no other, so it stays due.
export function nextRunAfterMiss(
  expression: string,
  timezone: string,
): Date | null {
  return (
    computeNextRunSafe(expression, timezone) ??
    (isOneTime(expression) ? new Date() : null)
  );
}

// Starts the first job of an account's queue; the rest ride along and each
// run starts the next when its chain ends. Jobs of one account run one at a
// time: they share one conversation and one model key, and a burst of them
// hit the provider's rate limit together and all failed. Every queued job is
// already locked under invocationId. A job that can't be started is released
// and re-armed so it isn't stranded until the stale-lock reclaim. At the end
// of a chain the rest of the queue is left to the next sweep, which starts it
// on a new one: re-armed for its next occurrence, an hourly job at the end of a
// long queue was refused every hour and never ran.
export async function dispatchCronQueue(
  queue: QueuedCronJob[],
  invocationId: string,
  // How many self-calls in a row led here; the sweep itself is none.
  { calls = 0, nowOverride }: { calls?: number; nowOverride?: string } = {},
): Promise<boolean> {
  if (calls >= LAST_CALL_TO_START) {
    await leaveForNextSweep(queue, invocationId);
    return false;
  }
  for (let i = 0; i < queue.length; i++) {
    const head = queue[i]!;
    if (!(await refreshQueuedLock(head.jobId, invocationId))) continue;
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
          calls: calls + 1,
          ...(nowOverride ? { nowOverride } : {}),
          ...(head.scheduledFor ? { scheduledFor: head.scheduledFor } : {}),
          queue: queue.slice(i + 1),
        }),
        signal: AbortSignal.timeout(DISPATCH_TIMEOUT_MS),
      });
      if (res.ok) return true;
      if (res.status === LOOP_DETECTED) {
        await leaveForNextSweep(queue.slice(i), invocationId);
        return false;
      }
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

// Fresh stamp: a job that waited behind a long run keeps a live lock. False
// when it was paused, deleted or reclaimed meanwhile - not ours any more.
export async function refreshQueuedLock(
  jobId: string,
  invocationId: string,
): Promise<boolean> {
  try {
    const { count } = await db.cronJob.updateMany({
      where: { id: jobId, lockedBy: invocationId },
      data: { lockedAt: new Date() },
    });
    return count > 0;
  } catch (error) {
    console.error(`[cron/dispatch] lock refresh failed for ${jobId}:`, error);
    return false;
  }
}

// Unlocks them, still due at their own time so they go ahead of jobs that came
// due later. One that got a new time while it waited (the claim took the old
// one) keeps that.
async function leaveForNextSweep(
  queue: QueuedCronJob[],
  invocationId: string,
): Promise<void> {
  if (queue.length === 0) return;
  console.warn(
    `[cron/dispatch] ${queue.length} job(s) left for the next sweep`,
  );
  const unlocked = { lockedAt: null, lockedBy: null };
  for (const { jobId, scheduledFor } of queue) {
    const ours = { id: jobId, lockedBy: invocationId };
    try {
      await db.cronJob.updateMany({
        where: { ...ours, nextRunAt: null },
        data: {
          ...unlocked,
          nextRunAt: scheduledFor ? new Date(scheduledFor) : new Date(),
        },
      });
      await db.cronJob.updateMany({ where: ours, data: unlocked });
    } catch (error) {
      console.error(`[cron/dispatch] releasing job ${jobId} failed:`, error);
    }
  }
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
        nextRunAt: job ? nextRunAfterMiss(job.expression, job.timezone) : null,
      },
    });
  } catch (error) {
    console.error(`[cron/dispatch] releasing job ${jobId} failed:`, error);
  }
}
