import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { dispatchCronJobNow } from "~/server/cron/dispatch-now";
import { requireSpaceMember } from "~/server/office/spaces/access";
import {
  SPACE_SMOKE_BREAK_JOB_KIND,
  syncSpaceSmokeBreakJob,
} from "~/server/office/spaces/smoke-break-job";
import { spaceIdInput } from "./space-id.schema";

// Any member can send the space's agents out now; it runs through the
// space's job so it gets the same lock, history and ceiling.
export const runSmokeBreakNow = protectedProcedure
  .input(spaceIdInput)
  .mutation(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    const job =
      (await syncSpaceSmokeBreakJob(
        input.spaceId,
        membership.space.smokeBreakEnabled,
      )) ??
      (await db.cronJob.findFirst({
        where: { spaceId: input.spaceId, kind: SPACE_SMOKE_BREAK_JOB_KIND },
        select: { id: true },
      })) ??
      (await syncSpaceSmokeBreakJob(input.spaceId, true));
    if (!job) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "The space's smoke break job could not be created.",
      });
    }
    await dispatchCronJobNow(job.id);
    return { started: true };
  });
