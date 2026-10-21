import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { canUseAssistantBrief } from "~/server/assistant/access";
import { getPrepConsent as readPrepConsent } from "~/server/assistant/prep/consent";
import { prepConsentSchema } from "~/server/assistant/prep/prep.schema";

export const getPrepConsent = protectedProcedure
  .output(prepConsentSchema)
  .query(async ({ ctx }) => {
    if (!canUseAssistantBrief(ctx.session.user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Assistant briefs are not enabled for this account.",
      });
    }
    const { currentModel, granted, active } = await readPrepConsent(
      ctx.session.user.id,
    );
    return { currentModel, granted, active };
  });
