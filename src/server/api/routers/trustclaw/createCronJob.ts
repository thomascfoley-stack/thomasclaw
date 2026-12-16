import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { scheduleNextFire } from "~/server/clients/qstash";
import { recordActivity } from "./activity-memory";
import {
  computeNextRunAt,
  validateCronExpression,
} from "./agent/tools/cron-utils";
import { isOver } from "./agent/tools/schedule-once";
import { createCronJobInput } from "./createCronJob.schema";

export const createCronJob = protectedProcedure
  .input(createCronJobInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true, user: { select: { timezone: true } } },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }

    const timezone = input.timezone ?? instance.user.timezone;
    let nextRunAt: Date | null;
    try {
      if (!validateCronExpression(input.expression)) throw new Error("invalid");
      nextRunAt = computeNextRunAt(input.expression, timezone);
    } catch {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: isOver(input.expression, timezone)
          ? "That time has already passed."
          : "That schedule isn't a valid cron expression.",
      });
    }

    const job = await db.cronJob.create({
      data: {
        instanceId: instance.id,
        expression: input.expression,
        prompt: input.prompt,
        timezone,
        nextRunAt,
      },
      select: { id: true, expression: true, enabled: true, nextRunAt: true },
    });
    await scheduleNextFire(job.id, job.nextRunAt);
    recordActivity(instance.id, {
      kind: "schedule",
      key: `cron_${job.id}`,
      title: `Scheduled a task (${job.expression}, ${timezone})`,
      text: input.prompt,
    });
    return job;
  });
