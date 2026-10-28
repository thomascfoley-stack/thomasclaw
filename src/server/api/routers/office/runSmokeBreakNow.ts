import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { dispatchCronJobNow } from "~/server/cron/dispatch-now";
import { syncSmokeBreakJob } from "~/server/office/smoke-break/job";

// Starts tonight's smoke break right now, through the job so it gets the
// same lock, history and duration ceiling as the scheduled one.
export const runSmokeBreakNow = protectedProcedure.mutation(async ({ ctx }) => {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: ctx.session.user.id },
    select: { id: true, smokeBreakEnabled: true },
  });
  if (!instance) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
  }
  const job = await syncSmokeBreakJob(instance.id, instance.smokeBreakEnabled);
  const jobId =
    job?.id ??
    (
      await db.cronJob.findFirst({
        where: { instanceId: instance.id, kind: "office_smoke_break" },
        select: { id: true },
      })
    )?.id ??
    (await syncSmokeBreakJob(instance.id, true))?.id;
  if (!jobId) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "The smoke break job could not be created.",
    });
  }
  await dispatchCronJobNow(jobId);
  return { started: true };
});
