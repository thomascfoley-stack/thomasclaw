import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { canUseAssistantBrief } from "~/server/assistant/access";
import { getAssistantBrief } from "~/server/assistant/brief/get-brief";
import { assistantBriefSchema } from "~/server/assistant/brief/brief.schema";

export const getBrief = protectedProcedure
  .output(assistantBriefSchema)
  .query(async ({ ctx }) => {
    if (!canUseAssistantBrief(ctx.session.user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Assistant briefs are not enabled for this account.",
      });
    }
    return getAssistantBrief(ctx.session.user.id);
  });
