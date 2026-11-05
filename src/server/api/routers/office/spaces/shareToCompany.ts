import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { messageText } from "~/server/office/app-bots";
import { requireCompanyMembership } from "~/server/office/spaces/company";
import { hashId } from "~/server/office/spaces/documents";
import {
  shareToSpace,
  SHARE_TEXT_MAX,
  SHARE_TITLE_MAX,
} from "~/server/office/spaces/items";
import { shareToCompanyInput } from "./shareToCompany.schema";

function titleFrom(text: string, prefix: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  const room = SHARE_TITLE_MAX - prefix.length;
  return `${prefix}${line.length > room ? `${line.slice(0, room - 1)}…` : line}`;
}

// "Share to the company brain" from a memory or a chat answer. The id is
// stable per source, so sharing the same thing twice updates one item.
export const shareToCompany = protectedProcedure
  .input(shareToCompanyInput)
  .mutation(async ({ ctx, input }) => {
    const membership = await requireCompanyMembership(ctx.session.user);
    if (input.from === "memory") {
      return shareToSpace({
        membership,
        id: hashId(
          "space_share_mem",
          `${ctx.session.user.id}:${input.memoryId}`,
        ),
        title: titleFrom(input.text, "Memory: "),
        text: input.text,
      });
    }

    const message = await db.message.findFirst({
      where: {
        id: input.messageId,
        role: "assistant",
        instance: { userId: ctx.session.user.id },
      },
      select: { content: true, conversationId: true, createdAt: true },
    });
    const answer =
      (message ? messageText(message.content) : null) ?? input.text;
    const asked = message?.conversationId
      ? await db.message.findFirst({
          where: {
            conversationId: message.conversationId,
            role: "user",
            messageType: "regular",
            createdAt: { lt: message.createdAt },
          },
          orderBy: { createdAt: "desc" },
          select: { content: true },
        })
      : null;
    const question = asked ? messageText(asked.content) : null;
    const text = question ? `Asked: ${question}\n\nAnswer: ${answer}` : answer;
    return shareToSpace({
      membership,
      id: hashId("space_share_msg", input.messageId),
      title: titleFrom(question ?? answer, "Chat: "),
      text: text.slice(0, SHARE_TEXT_MAX),
    });
  });
