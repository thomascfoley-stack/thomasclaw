import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { canUseAssistantBrief } from "~/server/assistant/access";
import { getMeetingPrep } from "~/server/assistant/prep/get-meeting-prep";
import { assistantMeetingPrepSchema } from "~/server/assistant/prep/prep.schema";

// A mutation, not a query: it spends model budget and sends source data to
// a provider, so it only ever runs on an explicit click.
export const prepareMeetings = protectedProcedure
  .output(assistantMeetingPrepSchema)
  .mutation(async ({ ctx }) => {
    if (!canUseAssistantBrief(ctx.session.user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Assistant briefs are not enabled for this account.",
      });
    }
    return getMeetingPrep(ctx.session.user.id);
  });
