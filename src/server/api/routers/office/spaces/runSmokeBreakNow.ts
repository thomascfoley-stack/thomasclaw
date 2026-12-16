import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { resolveAgentModel } from "~/server/api/routers/trustclaw/agent/resolve-model";
import { db } from "~/server/clients/db";
import { dispatchCronJobNow } from "~/server/cron/dispatch-now";
import { requireSpaceMember } from "~/server/office/spaces/access";
import {
  SPACE_SMOKE_BREAK_JOB_KIND,
  syncSpaceSmokeBreakJob,
} from "~/server/office/spaces/smoke-break-job";
import { spaceIdInput } from "./space-id.schema";

// Any member can send the space's agents out now; it runs through the
// space's job so it gets the same lock, history and ceiling. It never turns
// the nightly run on.
export const runSmokeBreakNow = protectedProcedure
  .input(spaceIdInput)
  .mutation(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    // The space's agents speak with its owner's key: without one nobody can
    // talk, and only the owner can add it.
    const payer = await db.composioClawInstance.findUnique({
      where: { userId: membership.space.ownerUserId },
      select: { id: true, anthropicModel: true },
    });
    if (payer) {
      await resolveAgentModel(payer.id, payer.anthropicModel).catch(
        (error: Error) => {
          if (membership.space.ownerUserId === ctx.session.user.id) throw error;
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "The space's owner needs to add an AI key first.",
          });
        },
      );
    }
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
