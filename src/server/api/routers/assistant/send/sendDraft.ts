import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { canUseAssistantSends } from "~/server/assistant/access";
import { sendAssistantDraft } from "~/server/assistant/send/send-draft";
import {
  sendDraftInput,
  sendDraftOutput,
} from "~/server/assistant/send/send.schema";

// The user's Send tap. Separate from every read: its own gate, the preview
// hash as the contract, and a ledger row so a draft goes out at most once.
export const sendDraft = protectedProcedure
  .input(sendDraftInput)
  .output(sendDraftOutput)
  .mutation(async ({ ctx, input }) => {
    if (!canUseAssistantSends(ctx.session.user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Sending from the Assistant is not enabled for this account.",
      });
    }
    return sendAssistantDraft(ctx.session.user.id, input);
  });
