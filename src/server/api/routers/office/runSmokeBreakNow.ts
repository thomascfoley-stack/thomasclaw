import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { resolveAgentModel } from "~/server/api/routers/trustclaw/agent/resolve-model";
import { db } from "~/server/clients/db";
import { dispatchCronJobNow } from "~/server/cron/dispatch-now";
import { syncSmokeBreakJob } from "~/server/office/smoke-break/job";

// Starts tonight's smoke break right now, through the job so it gets the
// same lock, history and duration ceiling as the scheduled one. It never turns
// the nightly run on: a job made here is off unless that switch is on.
export const runSmokeBreakNow = protectedProcedure.mutation(async ({ ctx }) => {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: ctx.session.user.id },
    select: { id: true, smokeBreakEnabled: true, anthropicModel: true },
  });
  if (!instance) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
  }
  // Without a key nobody can talk: this says so now, on the button.
  await resolveAgentModel(instance.id, instance.anthropicModel);
  const job = await syncSmokeBreakJob(instance.id, instance.smokeBreakEnabled, {
    ensure: true,
  });
  if (!job) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "The smoke break job could not be created.",
    });
  }
  await dispatchCronJobNow(job.id);
  return { started: true };
});
