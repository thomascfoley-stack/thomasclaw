import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { canUseAssistantBrief } from "~/server/assistant/access";
import { revokePrepConsent as revoke } from "~/server/assistant/prep/consent";
import { prepConsentSchema } from "~/server/assistant/prep/prep.schema";

export const revokePrepConsent = protectedProcedure
  .output(prepConsentSchema)
  .mutation(async ({ ctx }) => {
    if (!canUseAssistantBrief(ctx.session.user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Assistant briefs are not enabled for this account.",
      });
    }
    return revoke(ctx.session.user.id);
  });
