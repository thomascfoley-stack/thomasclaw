import { protectedProcedure } from "~/server/api/trpc";
import { canUseAssistantSends } from "~/server/assistant/access";
import {
  sendAccessInput,
  sendAccessOutput,
} from "~/server/assistant/send/send.schema";
import { ASSISTANT_CONVERSATION_KIND } from "~/server/assistant/thread/conversation";
import { db } from "~/server/clients/db";

// Whether the chat shows a Send button on draft cards in this conversation:
// only in the caller's own Assistant thread, and only behind the sends gate.
// Answers false instead of refusing, since any chat may ask.
export const getSendAccess = protectedProcedure
  .input(sendAccessInput)
  .output(sendAccessOutput)
  .query(async ({ ctx, input }) => {
    if (!canUseAssistantSends(ctx.session.user)) return { enabled: false };
    const thread = await db.conversation.findFirst({
      where: {
        id: input.conversationId,
        kind: ASSISTANT_CONVERSATION_KIND,
        instance: { userId: ctx.session.user.id },
      },
      select: { id: true },
    });
    return { enabled: thread !== null };
  });
