import "server-only";
import moment from "moment-timezone";
import { db } from "~/server/clients/db";
import { cancelScheduledFire, scheduleNextFire } from "~/server/clients/qstash";
import { computeNextRunAt } from "~/server/api/routers/trustclaw/agent/tools/cron-utils";

// A space's smoke break is a cron job on the space owner's instance, with
// the space's id on the row, so it gets the same lock, history and
// auto-pause as every other job. It fires at 4:30 in the owner's timezone,
// after the owner's own night (on Vercel Hobby without QStash both run at
// the daily sweep, one after the other).

export const SPACE_SMOKE_BREAK_JOB_KIND = "office_space_smoke_break";
export const SPACE_SMOKE_BREAK_EXPRESSION = "30 4 * * *";

export async function syncSpaceSmokeBreakJob(
  spaceId: string,
  enabled: boolean,
): Promise<{ id: string; nextRunAt: Date | null } | null> {
  const space = await db.officeSpace.findUnique({
    where: { id: spaceId },
    select: {
      name: true,
      owner: {
        select: { timezone: true, instances: { select: { id: true }, take: 1 } },
      },
    },
  });
  const instanceId = space?.owner.instances[0]?.id;
  if (!space || !instanceId) return null;
  const existing = await db.cronJob.findFirst({
    where: { spaceId, kind: SPACE_SMOKE_BREAK_JOB_KIND },
    orderBy: { id: "asc" },
    select: { id: true, enabled: true, nextRunAt: true, timezone: true },
  });
  if (!existing && !enabled) return null;
  const timezone =
    existing?.timezone ??
    (moment.tz.zone(space.owner.timezone) ? space.owner.timezone : "UTC");
  if (existing?.enabled === enabled) return existing;

  let nextRunAt: Date | null = null;
  try {
    nextRunAt = enabled
      ? computeNextRunAt(SPACE_SMOKE_BREAK_EXPRESSION, timezone)
      : null;
  } catch {
    nextRunAt = null;
  }
  const data = {
    expression: SPACE_SMOKE_BREAK_EXPRESSION,
    prompt: `Smoke break for the ${space.name} space: the seated agents and the house models argue about the business from what the space knows, a judge picks the top ideas, and every member gets the write-up by email.`,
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
        data: { instanceId, spaceId, kind: SPACE_SMOKE_BREAK_JOB_KIND, ...data },
        select: { id: true, nextRunAt: true },
      });
  if (enabled) await scheduleNextFire(job.id, nextRunAt);
  else await cancelScheduledFire(job.id).catch(() => undefined);
  return job;
}
