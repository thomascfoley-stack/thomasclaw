import "server-only";
import { db } from "~/server/clients/db";
import { cancelScheduledFire, scheduleNextFire } from "~/server/clients/qstash";
import { computeNextRunSafe } from "~/server/api/routers/trustclaw/agent/tools/cron-utils";
import {
  planTeamJobSync,
  safeTimezone,
  TEAM_JOBS,
  type TeamJobKind,
} from "./schedule";

// Keeps an instance's standup and weekly review jobs in step with its
// settings. A job is created the first time the user has an agent, so a
// user without agents never gets either.
export async function syncTeamJob(
  instanceId: string,
  kind: TeamJobKind,
  wanted: boolean,
  timezone: string,
): Promise<void> {
  const existing = await db.cronJob.findFirst({
    where: { instanceId, kind },
    orderBy: { id: "asc" },
    select: { id: true, enabled: true, expression: true, timezone: true },
  });
  const plan = planTeamJobSync(existing, wanted);
  if (plan === "none") return;
  if (plan === "create") {
    const spec = TEAM_JOBS[kind];
    const tz = safeTimezone(timezone);
    const job = await db.cronJob.create({
      data: {
        instanceId,
        kind,
        expression: spec.expression,
        prompt: spec.prompt,
        timezone: tz,
        nextRunAt: computeNextRunSafe(spec.expression, tz),
      },
      select: { id: true, nextRunAt: true },
    });
    await scheduleNextFire(job.id, job.nextRunAt);
    return;
  }
  if (!existing) return;
  if (plan === "enable") {
    const nextRunAt = computeNextRunSafe(existing.expression, existing.timezone);
    await db.cronJob.update({
      where: { id: existing.id },
      data: { enabled: true, nextRunAt, consecutiveFailures: 0, lastError: null },
    });
    await scheduleNextFire(existing.id, nextRunAt);
    return;
  }
  await db.cronJob.update({
    where: { id: existing.id },
    data: { enabled: false, nextRunAt: null, lockedAt: null, lockedBy: null },
  });
  await cancelScheduledFire(existing.id).catch(() => undefined);
}

// Both rituals, from the instance's switches. Returns false while the user
// has no agents (nothing was created, so a later call should try again).
export async function syncTeamJobs(
  instanceId: string,
  options: { timezone?: string } = {},
): Promise<boolean> {
  const instance = await db.composioClawInstance.findUnique({
    where: { id: instanceId },
    select: {
      standupEnabled: true,
      agentReviewEnabled: true,
      user: { select: { timezone: true } },
      _count: {
        select: {
          conversations: {
            where: { isAgent: true, kind: "chat", deletedAt: null },
          },
        },
      },
    },
  });
  if (!instance || instance._count.conversations === 0) return false;
  const timezone = options.timezone ?? instance.user.timezone;
  await syncTeamJob(instanceId, "agent_standup", instance.standupEnabled, timezone);
  await syncTeamJob(
    instanceId,
    "agent_weekly_review",
    instance.agentReviewEnabled,
    timezone,
  );
  return true;
}

// Once per process per instance, from the roster's first load and from
// agent saves: the jobs exist from the user's first agent onward.
const ensured = new Set<string>();
export function ensureTeamJobs(
  instanceId: string,
  options: { timezone?: string } = {},
): void {
  if (ensured.has(instanceId)) return;
  ensured.add(instanceId);
  void syncTeamJobs(instanceId, options)
    .then((settled) => {
      if (!settled) ensured.delete(instanceId);
    })
    .catch((error: Error) => {
      ensured.delete(instanceId);
      console.error(`[agents] couldn't schedule the team jobs: ${error.message}`);
    });
}
