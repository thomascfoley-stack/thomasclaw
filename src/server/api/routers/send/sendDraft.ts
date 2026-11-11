import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import {
  canUseDraftSends,
  SENDS_NOT_ENABLED_MESSAGE,
} from "~/server/gmail-send/access";
import { sendGmailDraft } from "~/server/gmail-send/send-draft";
import {
  sendDraftInput,
  sendDraftOutput,
} from "~/server/gmail-send/send.schema";

// The user's Send tap. Separate from every read: its own gate, the preview
// hash as the contract, and a ledger row so a draft goes out at most once.
export const sendDraft = protectedProcedure
  .input(sendDraftInput)
  .output(sendDraftOutput)
  .mutation(async ({ ctx, input }) => {
    if (!canUseDraftSends(ctx.session.user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: SENDS_NOT_ENABLED_MESSAGE,
      });
    }
    return sendGmailDraft(ctx.session.user.id, input);
  });
