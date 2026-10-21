import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { canUseAssistantBrief } from "~/server/assistant/access";

// Every Assistant procedure sits behind the same account-scoped gate as the
// brief page: the pilot flag plus the optional exact-email allow-list.
export const assistantProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!canUseAssistantBrief(ctx.session.user)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "The Assistant is not enabled for this account.",
    });
  }
  return next();
});
