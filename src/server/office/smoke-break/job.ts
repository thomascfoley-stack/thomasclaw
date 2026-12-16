import "server-only";
import moment from "moment-timezone";
import { db } from "~/server/clients/db";
import { cancelScheduledFire, scheduleNextFire } from "~/server/clients/qstash";
import { computeNextRunAt } from "~/server/api/routers/trustclaw/agent/tools/cron-utils";

// The smoke break rides the cron contract as its own job kind, one per
// instance, so it gets the lock, run history, auto-pause and the exact
// timing QStash gives (on Vercel Hobby without QStash it fires at the
// daily sweep instead). Free time starts at 4 AM in the user's timezone.

export const SMOKE_BREAK_JOB_KIND = "office_smoke_break";
export const SMOKE_BREAK_EXPRESSION = "0 4 * * *";
export const SMOKE_BREAK_PROMPT =
  "Smoke break: free time at the dumpster. The agents argue about the business, a judge picks the top ideas, and the write-up goes out by email.";

async function instanceTimezone(instanceId: string): Promise<string> {
  const instance = await db.composioClawInstance.findUnique({
    where: { id: instanceId },
    select: { user: { select: { timezone: true } } },
  });
  const timezone = instance?.user.timezone ?? "UTC";
  return moment.tz.zone(timezone) ? timezone : "UTC";
}

// Creates the job when the office is first opened with the break enabled,
// and keeps its enabled flag in step with the instance setting.
export async function syncSmokeBreakJob(
  instanceId: string,
  enabled: boolean,
  // ensure: make a missing job too (off unless `enabled`), and never turn a
  // paused one back on.
  { ensure = false } = {},
): Promise<{ id: string; nextRunAt: Date | null } | null> {
  const existing = await db.cronJob.findFirst({
    where: { instanceId, kind: SMOKE_BREAK_JOB_KIND },
    orderBy: { id: "asc" },
    select: { id: true, enabled: true, nextRunAt: true, timezone: true },
  });
  if (!existing && !enabled && !ensure) return null;
  if (ensure && existing?.enabled === false) return existing;
  const timezone = existing?.timezone ?? (await instanceTimezone(instanceId));
  if (existing?.enabled === enabled) return existing;

  let nextRunAt: Date | null = null;
  try {
    nextRunAt = enabled
      ? computeNextRunAt(SMOKE_BREAK_EXPRESSION, timezone)
      : null;
  } catch {
    nextRunAt = null;
  }
  const data = {
    expression: SMOKE_BREAK_EXPRESSION,
    prompt: SMOKE_BREAK_PROMPT,
    timezone,
    enabled,
    nextRunAt,
    lockedAt: null,
    lockedBy: null,
    consecutiveFailures: 0,
    lastError: null,
  };
  const job = existing
    ? await db.cronJob.update({
        where: { id: existing.id },
        data,
        select: { id: true, nextRunAt: true },
      })
    : await db.cronJob.create({
        data: { instanceId, kind: SMOKE_BREAK_JOB_KIND, ...data },
        select: { id: true, nextRunAt: true },
      });
  if (enabled) await scheduleNextFire(job.id, nextRunAt);
  else await cancelScheduledFire(job.id).catch(() => undefined);
  return job;
}
