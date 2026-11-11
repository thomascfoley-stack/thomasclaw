import type { Prisma } from "~/generated/prisma/client";
import {
  cancelScheduledFire,
  scheduleNextFire,
} from "~/server/clients/qstash";
import {
  DEFAULT_HEARTBEAT_EXPRESSION,
  HEARTBEAT_JOB_KIND,
} from "./agent/agent-identity";
import { computeNextRunAt } from "./agent/tools/cron-utils";

type Client = Prisma.TransactionClient;

// An agent's heartbeat is one cron job of kind "agent_heartbeat" on its
// thread, so it rides the same scheduling, locking and auto-pause as every
// other scheduled task. Turning it on creates or re-enables that job;
// turning it off pauses it. Returns the job whose next fire needs syncing.
export async function setAgentHeartbeat(
  client: Client,
  params: {
    instanceId: string;
    conversationId: string;
    enabled: boolean;
    timezone: string;
  },
): Promise<{ id: string; enabled: boolean; nextRunAt: Date | null } | null> {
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
        expression: DEFAULT_HEARTBEAT_EXPRESSION,
        prompt: "Heartbeat",
        timezone: params.timezone,
        nextRunAt: computeNextRunAt(
          DEFAULT_HEARTBEAT_EXPRESSION,
          params.timezone,
        ),
      },
      select: { id: true, enabled: true, nextRunAt: true },
    });
  }
  if (existing.enabled === params.enabled) return null;
  return client.cronJob.update({
    where: { id: existing.id },
    data: {
      enabled: params.enabled,
      nextRunAt: params.enabled
        ? computeNextRunAt(existing.expression, existing.timezone)
        : null,
      ...(params.enabled
        ? { consecutiveFailures: 0, lastError: null }
        : { lockedAt: null, lockedBy: null }),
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
