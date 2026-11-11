import type { Prisma } from "~/generated/prisma/client";
import {
  cancelScheduledFire,
  scheduleNextFire,
} from "~/server/clients/qstash";
import { HEARTBEAT_JOB_KIND } from "./agent/agent-identity";
import {
  heartbeatExpression,
  type HeartbeatSchedule,
} from "./agent/heartbeat-schedule";
import { computeNextRunAt } from "./agent/tools/cron-utils";

type Client = Prisma.TransactionClient;

// An agent's heartbeat is one cron job of kind "agent_heartbeat" on its
// thread, so it rides the same scheduling, locking and auto-pause as every
// other scheduled task. Turning it on creates or re-enables that job;
// turning it off pauses it; a new schedule or timezone rewrites its
// expression and next run. Returns the job whose next fire needs syncing.
export async function setAgentHeartbeat(
  client: Client,
  params: {
    instanceId: string;
    conversationId: string;
    enabled: boolean;
    schedule: HeartbeatSchedule;
    timezone: string;
  },
): Promise<{ id: string; enabled: boolean; nextRunAt: Date | null } | null> {
  const expression = heartbeatExpression(params.schedule);
  const existing = await client.cronJob.findFirst({
    where: {
      instanceId: params.instanceId,
      conversationId: params.conversationId,
      kind: HEARTBEAT_JOB_KIND,
    },
    select: { id: true, expression: true, timezone: true, enabled: true },
  });
  if (!existing) {
    if (!params.enabled) return null;
    return client.cronJob.create({
      data: {
        instanceId: params.instanceId,
        conversationId: params.conversationId,
        kind: HEARTBEAT_JOB_KIND,
        expression,
        prompt: "Heartbeat",
        timezone: params.timezone,
        nextRunAt: computeNextRunAt(expression, params.timezone),
      },
      select: { id: true, enabled: true, nextRunAt: true },
    });
  }
  const rescheduled =
    existing.expression !== expression ||
    existing.timezone !== params.timezone;
  if (existing.enabled === params.enabled && !rescheduled) return null;
  const turnedOn = params.enabled && !existing.enabled;
  return client.cronJob.update({
    where: { id: existing.id },
    data: {
      expression,
      timezone: params.timezone,
      enabled: params.enabled,
      nextRunAt: params.enabled
        ? computeNextRunAt(expression, params.timezone)
        : null,
      ...(turnedOn
        ? { consecutiveFailures: 0, retryAttempt: 0, lastError: null }
        : {}),
      ...(params.enabled ? {} : { lockedAt: null, lockedBy: null }),
    },
    select: { id: true, enabled: true, nextRunAt: true },
  });
}

// External HTTP, so it runs after the transaction that changed the job.
export async function syncHeartbeatFire(
  job: { id: string; enabled: boolean; nextRunAt: Date | null } | null,
): Promise<void> {
  if (!job) return;
  if (job.enabled) await scheduleNextFire(job.id, job.nextRunAt);
  else await cancelScheduledFire(job.id).catch(() => undefined);
}
