import { zodSchema } from "ai";
import type { Tool } from "ai";
import { db } from "~/server/clients/db";
import { recordActivity } from "../../activity-memory";
import {
  scheduleNextFire,
  cancelScheduledFire,
} from "~/server/clients/qstash";
import { syncJobSwitch } from "~/server/cron/job-switch";
import { computeNextRunAt, validateCronExpression } from "./cron-utils";
import { isOver, oneTimeExpression } from "./schedule-once";
import { scheduleSchema, type ScheduleInput } from "./schedule.schema";
import { HEARTBEAT_JOB_KIND } from "../agent-identity";
import {
  deletedAgentIds,
  notOnDeletedAgents,
} from "../../deleted-agent-jobs";

const BAD_RUN_AT =
  "'runAt' must be a date and time that is still ahead, like 2026-12-20T15:30";

// What a task is stored under: its cron expression, or for one that happens
// once its date and time (some models put that in 'expression' too). Null when
// runAt isn't one.
function storedSchedule(
  p: { runAt?: string; expression?: string },
  timezone: string,
): string | null {
  const once = oneTimeExpression(p.runAt ?? p.expression ?? "", timezone);
  return once ?? (p.runAt ? null : (p.expression ?? null));
}

export function createScheduleTool(
  instanceId: string,
  defaultTimezone: string,
  // The agent thread this run is in: a task created here belongs to that
  // agent and runs in its thread.
  agentConversationId?: string,
): Tool<ScheduleInput, Record<string, unknown>> {
  return {
    description: "Create, list, update, pause, resume, or delete scheduled tasks",
    inputSchema: zodSchema(scheduleSchema),
    execute: async ({
      action,
      expression: cron,
      runAt,
      prompt,
      timezone,
      jobId,
    }) => {
      const tz = timezone ?? defaultTimezone;

      switch (action) {
        case "create": {
          if ((!cron && !runAt) || !prompt) {
            return {
              error:
                "'prompt' and either 'expression' or 'runAt' are required for create",
            };
          }
          const expression = storedSchedule({ runAt, expression: cron }, tz);
          if (!expression || isOver(expression, tz)) {
            return { error: BAD_RUN_AT };
          }

          try {
            if (!validateCronExpression(expression)) {
              return { error: "Invalid cron expression" };
            }

            const nextRun = computeNextRunAt(expression, tz);

            const job = await db.cronJob.create({
              data: {
                instanceId,
                expression,
                prompt,
                timezone: tz,
                nextRunAt: nextRun,
                ...(agentConversationId
                  ? { conversationId: agentConversationId }
                  : {}),
              },
              select: {
                id: true,
                expression: true,
                prompt: true,
                nextRunAt: true,
              },
            });

            // Push scheduling (no-op when QStash is off; the sweeper covers it).
            await scheduleNextFire(job.id, job.nextRunAt);
            recordActivity(instanceId, {
              kind: "schedule",
              key: `cron_${job.id}`,
              title: `Scheduled a task (${job.expression}, ${tz})`,
              text: job.prompt,
            });

            return {
              created: true,
              jobId: job.id,
              expression: job.expression,
              prompt: job.prompt,
              timezone: tz,
              nextRunAt: job.nextRunAt?.toISOString(),
            };
          } catch {
            return { error: "Invalid cron expression" };
          }
        }

        case "list": {
          // Paused jobs are included so the agent can report on and delete
          // them - filtering to enabled-only made them invisible.
          const jobs = await db.cronJob.findMany({
            // An agent's own heartbeat is not a task the user manages here,
            // and a deleted agent's tasks are hidden with it.
            where: {
              instanceId,
              kind: { not: HEARTBEAT_JOB_KIND },
              ...notOnDeletedAgents(await deletedAgentIds(instanceId)),
            },
            select: {
              id: true,
              expression: true,
              prompt: true,
              timezone: true,
              enabled: true,
              lastRunAt: true,
              nextRunAt: true,
              lastError: true,
            },
            orderBy: { nextRunAt: "asc" },
          });

          return {
            jobs: jobs.map((j) => ({
              jobId: j.id,
              expression: j.expression,
              prompt: j.prompt,
              timezone: j.timezone,
              enabled: j.enabled,
              lastRunAt: j.lastRunAt?.toISOString() ?? null,
              nextRunAt: j.nextRunAt?.toISOString() ?? null,
              lastError: j.lastError,
            })),
          };
        }

        case "update": {
          if (!jobId) return { error: "'jobId' is required for update" };
          if (!cron && !runAt && !prompt && !timezone) {
            return {
              error:
                "Pass at least one of 'expression', 'runAt', 'prompt' or 'timezone' to update",
            };
          }
          const job = await db.cronJob.findFirst({
            where: { id: jobId, instanceId },
          });
          if (!job) return { error: "Job not found" };

          const nextTimezone = timezone ?? job.timezone;
          const moved = Boolean(cron ?? runAt);
          const nextExpression = moved
            ? storedSchedule({ runAt, expression: cron }, nextTimezone)
            : job.expression;
          if (!nextExpression || (moved && isOver(nextExpression, nextTimezone))) {
            return { error: BAD_RUN_AT };
          }
          // A one-time task is switched off once it has run: a new time turns
          // it back on.
          const revived =
            !job.enabled && moved && isOver(job.expression, job.timezone);
          const enabled = job.enabled || revived;
          try {
            if (!validateCronExpression(nextExpression)) {
              return { error: "Invalid cron expression" };
            }
            const nextRunAt = enabled
              ? computeNextRunAt(nextExpression, nextTimezone)
              : null;
            const updated = await db.cronJob.update({
              where: { id: job.id },
              data: {
                expression: nextExpression,
                timezone: nextTimezone,
                prompt: prompt ?? job.prompt,
                nextRunAt,
                ...(revived
                  ? { enabled, consecutiveFailures: 0, lastError: null }
                  : {}),
              },
              select: {
                id: true,
                expression: true,
                prompt: true,
                timezone: true,
                enabled: true,
                nextRunAt: true,
              },
            });
            if (updated.enabled) {
              await scheduleNextFire(updated.id, updated.nextRunAt);
            }
            recordActivity(instanceId, {
              kind: "schedule",
              key: `cron_${updated.id}`,
              title: `Changed a scheduled task (${updated.expression}, ${updated.timezone})`,
              text: updated.prompt,
            });
            return {
              updated: true,
              jobId: updated.id,
              expression: updated.expression,
              prompt: updated.prompt,
              timezone: updated.timezone,
              enabled: updated.enabled,
              nextRunAt: updated.nextRunAt?.toISOString() ?? null,
              previous: {
                expression: job.expression,
                prompt: job.prompt,
                timezone: job.timezone,
              },
            };
          } catch {
            return { error: "Invalid cron expression" };
          }
        }

        case "pause":
        case "resume": {
          if (!jobId) return { error: `'jobId' is required for ${action}` };
          const job = await db.cronJob.findFirst({
            where: { id: jobId, instanceId },
          });
          if (!job) return { error: "Job not found" };

          const enabled = action === "resume";
          if (enabled && isOver(job.expression, job.timezone)) {
            return {
              error:
                "This task was set to run once and its time has passed. Update it with a new 'runAt' instead.",
            };
          }
          const updated = await db.cronJob.update({
            where: { id: job.id },
            data: {
              enabled,
              nextRunAt: enabled
                ? computeNextRunAt(job.expression, job.timezone)
                : null,
              ...(enabled
                ? { consecutiveFailures: 0, retryAttempt: 0, lastError: null }
                : { lockedAt: null, lockedBy: null, retryAttempt: 0 }),
            },
            select: { id: true, enabled: true, nextRunAt: true },
          });
          await syncJobSwitch(db, job, enabled);
          if (updated.enabled) {
            await scheduleNextFire(updated.id, updated.nextRunAt);
          } else {
            await cancelScheduledFire(updated.id).catch(() => undefined);
          }
          recordActivity(instanceId, {
            kind: "schedule",
            key: `cron_${updated.id}`,
            title: `${enabled ? "Resumed" : "Paused"} a scheduled task (${job.expression})`,
            text: job.prompt,
          });
          return {
            [enabled ? "resumed" : "paused"]: true,
            jobId: updated.id,
            expression: job.expression,
            prompt: job.prompt,
            timezone: job.timezone,
            enabled: updated.enabled,
            nextRunAt: updated.nextRunAt?.toISOString() ?? null,
          };
        }

        case "delete": {
          if (!jobId) {
            return { error: "'jobId' is required for delete" };
          }

          const job = await db.cronJob.findFirst({
            where: { id: jobId, instanceId },
          });

          if (!job) {
            return { error: "Job not found" };
          }

          await cancelScheduledFire(jobId).catch(() => undefined);
          await db.cronJob.delete({ where: { id: jobId } });
          await syncJobSwitch(db, job, false);
          recordActivity(instanceId, {
            kind: "schedule",
            title: "Deleted a scheduled task",
            text: job.prompt,
          });

          return {
            deleted: true,
            jobId,
            expression: job.expression,
            prompt: job.prompt,
            timezone: job.timezone,
          };
        }
      }
    },
  };
}
