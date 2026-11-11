import { protectedProcedure } from "~/server/api/trpc";
import { canUseDraftSends } from "~/server/gmail-send/access";
import {
  sendAccessInput,
  sendAccessOutput,
} from "~/server/gmail-send/send.schema";
import { db } from "~/server/clients/db";

// Whether the chat shows a Send button on draft cards in this conversation:
// any of the caller's own conversations, behind the sends gate. Answers
// false instead of refusing, since any chat may ask.
export const getSendAccess = protectedProcedure
  .input(sendAccessInput)
  .output(sendAccessOutput)
  .query(async ({ ctx, input }) => {
    if (!canUseDraftSends(ctx.session.user)) return { enabled: false };
    const conversation = await db.conversation.findFirst({
      where: {
        id: input.conversationId,
        instance: { userId: ctx.session.user.id },
      },
      select: { id: true },
    });
    return { enabled: conversation !== null };
  });
