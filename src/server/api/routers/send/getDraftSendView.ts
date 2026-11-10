import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import {
  canUseDraftSends,
  SENDS_NOT_ENABLED_MESSAGE,
} from "~/server/gmail-send/access";
import { getDraftSendView as getView } from "~/server/gmail-send/draft-preview";
import {
  draftSendView,
  draftSendViewInput,
} from "~/server/gmail-send/send.schema";

// The Send dialog's preview: the draft read live from the user's Gmail
// (to, cc, bcc, subject, body and their hash), or the ledger's answer when
// the draft was already sent or may have been.
export const getDraftSendView = protectedProcedure
  .input(draftSendViewInput)
  .output(draftSendView)
  .query(async ({ ctx, input }) => {
    if (!canUseDraftSends(ctx.session.user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: SENDS_NOT_ENABLED_MESSAGE,
      });
    }
    return getView(ctx.session.user.id, input.draftId);
  });
