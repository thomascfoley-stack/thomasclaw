import moment from "moment-timezone";
import { TRPCError } from "@trpc/server";
import { isYearly } from "~/lib/cron-format";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import { computeNextRunSafe } from "./agent/tools/cron-utils";
import { runCronJobOnceInput } from "./runCronJobOnce.schema";

// Turns a task that comes back every year into one that runs on its next date
// only. Reminders made before one-time tasks existed are stored this way.
// Only the expression changes: the next run is the same moment, so the fire
// already queued for it still holds.
export const runCronJobOnce = protectedProcedure
  .input(runCronJobOnceInput)
  .mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;

    const instance = await db.composioClawInstance.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Claw instance not found",
      });
    }

    const job = await db.cronJob.findFirst({
      where: { id: input.jobId, instanceId: instance.id },
      select: {
        id: true,
        expression: true,
        timezone: true,
        prompt: true,
        enabled: true,
        nextRunAt: true,
      },
    });
    if (!job) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Cron job not found",
      });
    }

    const at = isYearly(job.expression)
      ? (job.nextRunAt ?? computeNextRunSafe(job.expression, job.timezone))
      : null;
    if (!at) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Only a task that comes back every year can be set to run once.",
      });
    }
    const expression = moment
      .tz(at, job.timezone)
      .format("YYYY-MM-DDTHH:mm:ss");

    // A run in progress settles on the schedule it finds at the end: given
    // the new one now, it would run again next year. So would a task whose run
    // ended since it was read, which is why the next run must be the same too.
    const changed = await db.cronJob.updateMany({
      where: {
        id: job.id,
        instanceId: instance.id,
        lockedAt: null,
        expression: job.expression,
        timezone: job.timezone,
        nextRunAt: job.nextRunAt,
      },
      data: { expression },
    });
    if (changed.count === 0) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "This task is running or was just changed. Try again in a moment.",
      });
    }

    recordActivity(instance.id, {
      kind: "schedule",
      key: `cron_${job.id}`,
      title: `Set a scheduled task to run once (${expression}, ${job.timezone})`,
      text: job.prompt,
    });

    return { id: job.id, expression, enabled: job.enabled };
  });
