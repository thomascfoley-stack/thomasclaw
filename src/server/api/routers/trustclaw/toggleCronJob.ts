import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import {
  scheduleNextFire,
  cancelScheduledFire,
} from "~/server/clients/qstash";
import { toggleCronJobInput } from "./toggleCronJob.schema";
import { computeNextRunAt } from "./agent/tools/cron-utils";
import { syncJobSwitch } from "~/server/cron/job-switch";

export const toggleCronJob = protectedProcedure
  .input(toggleCronJobInput)
  .mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;

    const updated = await db.$transaction(async (tx) => {
      const instance = await tx.composioClawInstance.findUnique({
        where: { userId },
        select: { id: true },
      });

      if (!instance) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Claw instance not found",
        });
      }

      const job = await tx.cronJob.findFirst({
        where: { id: input.jobId, instanceId: instance.id },
      });

      if (!job) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Cron job not found",
        });
      }

      const nextRunAt = input.enabled
        ? computeNextRunAt(job.expression, job.timezone)
        : null;

      const updated = await tx.cronJob.update({
        where: { id: input.jobId },
        data: {
          enabled: input.enabled,
          nextRunAt,
          // Re-enabling is a fresh start for the failure streak.
          // Pausing also drops a pending automatic retry.
          ...(input.enabled
            ? { consecutiveFailures: 0, retryAttempt: 0, lastError: null }
            : { lockedAt: null, lockedBy: null, retryAttempt: 0 }),
        },
        select: {
          id: true,
          enabled: true,
          nextRunAt: true,
        },
      });
      await syncJobSwitch(tx, job, input.enabled);
      recordActivity(instance.id, {
        kind: "schedule",
        key: `cron_${updated.id}`,
        title: `${updated.enabled ? "Resumed" : "Paused"} a scheduled task (${job.expression})`,
        text: job.prompt,
      });

      return updated;
    });

    // Sync the QStash one-shot AFTER the transaction commits (external HTTP
    // has no place inside a DB transaction). No-ops when QStash is off.
    if (updated.enabled) {
      await scheduleNextFire(updated.id, updated.nextRunAt);
    } else {
      await cancelScheduledFire(updated.id);
    }

    return updated;
  });
