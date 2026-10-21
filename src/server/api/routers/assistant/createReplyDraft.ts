import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { canUseAssistantDrafts } from "~/server/assistant/access";
import { createReplyDraft as create } from "~/server/assistant/draft/create-reply-draft";
import {
  createReplyDraftInput,
  createReplyDraftOutput,
} from "~/server/assistant/draft/draft.schema";

// The Assistant's one write procedure. Separate from the reads on purpose:
// its own input contract (including the explicit `confirm`), its own slug
// whitelist, and a read-back proof in the result.
export const createReplyDraft = protectedProcedure
  .input(createReplyDraftInput)
  .output(createReplyDraftOutput)
  .mutation(async ({ ctx, input }) => {
    if (!canUseAssistantDrafts(ctx.session.user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Assistant drafts are not enabled for this account.",
      });
    }
    return create(ctx.session.user.id, input);
  });
