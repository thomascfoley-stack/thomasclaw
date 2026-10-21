import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { canUseAssistantBrief } from "~/server/assistant/access";
import { grantPrepConsent as grant } from "~/server/assistant/prep/consent";
import {
  grantPrepConsentInput,
  prepConsentSchema,
} from "~/server/assistant/prep/prep.schema";

export const grantPrepConsent = protectedProcedure
  .input(grantPrepConsentInput)
  .output(prepConsentSchema)
  .mutation(async ({ ctx, input }) => {
    if (!canUseAssistantBrief(ctx.session.user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Assistant briefs are not enabled for this account.",
      });
    }
    return grant(ctx.session.user.id, input.model);
  });
