import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { resolveAgentModel } from "~/server/api/routers/trustclaw/agent/resolve-model";
import { db } from "~/server/clients/db";
import { dispatchCronJobNow } from "~/server/cron/dispatch-now";
import {
  requireFreeTimeOwner,
  requireSpaceMember,
} from "~/server/office/spaces/access";
import {
  SPACE_SMOKE_BREAK_JOB_KIND,
  syncSpaceSmokeBreakJob,
} from "~/server/office/spaces/smoke-break-job";
import { spaceIdInput } from "./space-id.schema";

// The space's owner sends its agents out now; it runs through the space's job
// so it gets the same lock, history and ceiling. It never turns the nightly
// run on.
export const runSmokeBreakNow = protectedProcedure
  .input(spaceIdInput)
  .mutation(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    await requireFreeTimeOwner(membership);
    // Without a key nobody can talk, so say that before anything starts.
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true, anthropicModel: true },
    });
    if (instance) await resolveAgentModel(instance.id, instance.anthropicModel);
    let job = await db.cronJob.findFirst({
      where: { spaceId: input.spaceId, kind: SPACE_SMOKE_BREAK_JOB_KIND },
      select: { id: true },
    });
    if (!job) {
      job = await syncSpaceSmokeBreakJob(input.spaceId, true);
      // Only switching it on makes the job, so switch it off again.
      if (!membership.space.smokeBreakEnabled) {
        await syncSpaceSmokeBreakJob(input.spaceId, false);
      }
    }
    if (!job) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "The space's smoke break job could not be created.",
      });
    }
    await dispatchCronJobNow(job.id);
    return { started: true };
  });
