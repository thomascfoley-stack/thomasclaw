import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { canUseAssistantSends } from "~/server/assistant/access";
import { getDraftSendView as getView } from "~/server/assistant/send/draft-preview";
import {
  draftSendView,
  draftSendViewInput,
} from "~/server/assistant/send/send.schema";

// The Send dialog's preview: the draft read live from the user's Gmail
// (to, cc, bcc, subject, body and their hash), or the ledger's answer when
// the draft was already sent or may have been.
export const getDraftSendView = protectedProcedure
  .input(draftSendViewInput)
  .output(draftSendView)
  .query(async ({ ctx, input }) => {
    if (!canUseAssistantSends(ctx.session.user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Sending from the Assistant is not enabled for this account.",
      });
    }
    return getView(ctx.session.user.id, input.draftId);
  });
