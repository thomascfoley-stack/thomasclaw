import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { stampFromDefaults } from "./agent/chat-agent";

export const createConversation = protectedProcedure.mutation(
  async ({ ctx }) => {
    const userId = ctx.session.user.id;

    const instance = await db.composioClawInstance.findUnique({
      where: { userId },
      select: {
        id: true,
        activePersonalityId: true,
        activeMemoryBucket: true,
      },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }

    // Atomic: the conversation and the active-pointer update commit together,
    // so a failed update can't orphan the conversation.
    return db.$transaction(async (tx) => {
      // An untouched chat is reused, so repeated clicks don't pile up
      // empty "New chat" rows.
      const empty = await tx.conversation.findFirst({
        where: {
          instanceId: instance.id,
          kind: "chat",
          title: "New chat",
          activeRunStartedAt: null,
          deletedAt: null,
          threadParentId: null,
          messages: { none: {} },
        },
        select: { id: true, title: true, lastMessageAt: true },
        orderBy: { createdAt: "desc" },
      });
      if (empty) {
        // Bump it to the top of the list, where a new chat is expected.
        await tx.conversation.update({
          where: { id: empty.id },
          data: { lastMessageAt: new Date(), ...stampFromDefaults(instance) },
        });
        await tx.composioClawInstance.update({
          where: { id: instance.id },
          data: { activeConversationId: empty.id },
        });
        return empty;
      }
      const conversation = await tx.conversation.create({
        data: {
          instanceId: instance.id,
          title: "New chat",
          ...stampFromDefaults(instance),
        },
        select: { id: true, title: true, lastMessageAt: true },
      });
      await tx.composioClawInstance.update({
        where: { id: instance.id },
        data: { activeConversationId: conversation.id },
      });
      return conversation;
    });
  },
);
