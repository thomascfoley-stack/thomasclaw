import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { messagePreview } from "./message-preview";
import { startThreadInput } from "./startThread.schema";

const DEFAULT_TITLE = "Thread";

// Opens a thread off a chat: a side conversation with its own history that
// keeps the parent's personality, memory bucket and members. A message has
// at most one thread, so asking again returns the one that exists.
export const startThread = protectedProcedure
  .input(startThreadInput)
  .mutation(async ({ input, ctx }) => {
    const userId = ctx.session.user.id;
    const instance = await db.composioClawInstance.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }

    const parent = await db.conversation.findFirst({
      where: {
        id: input.conversationId,
        instanceId: instance.id,
        deletedAt: null,
      },
      select: {
        id: true,
        threadParentId: true,
        personalityId: true,
        memoryBucket: true,
        memberIds: true,
      },
    });
    if (!parent) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Chat not found" });
    }
    if (parent.threadParentId) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "A thread can't have threads of its own",
      });
    }

    const root = input.messageId
      ? await db.message.findFirst({
          where: { id: input.messageId, conversationId: parent.id },
          select: { id: true, content: true, memoryOff: true },
        })
      : null;
    if (input.messageId && !root) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "That message isn't saved yet. Try again in a moment.",
      });
    }

    if (root) {
      const existing = await db.conversation.findFirst({
        where: {
          instanceId: instance.id,
          threadParentId: parent.id,
          threadRootMessageId: root.id,
          deletedAt: null,
        },
        select: { id: true, title: true },
      });
      if (existing) return { ...existing, created: false };
    }

    const named = input.title?.trim() ?? "";
    // A title is searched and shown in more places than the message.
    const fromRoot =
      root && !root.memoryOff ? messagePreview(root.content, 60) : "";
    const title =
      named.length > 0 ? named : fromRoot.length > 0 ? fromRoot : DEFAULT_TITLE;
    const thread = await db.conversation.create({
      data: {
        instanceId: instance.id,
        title,
        threadParentId: parent.id,
        threadRootMessageId: root?.id ?? null,
        personalityId: parent.personalityId,
        memoryBucket: parent.memoryBucket,
        memberIds: parent.memberIds,
      },
      select: { id: true, title: true },
    });
    return { ...thread, created: true };
  });
