import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { cancelScheduledFire } from "~/server/clients/qstash";
import { syncStandupRoomMembers } from "~/server/agents/standup/room";

export const deleteConversation = protectedProcedure
  .input(z.object({ id: z.string() }))
  .mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;

    const instance = await db.composioClawInstance.findUnique({
      where: { userId },
      select: { id: true, activeConversationId: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }

    const conversation = await db.conversation.findFirst({
      where: { id: input.id, instanceId: instance.id },
      select: { id: true, isAgent: true },
    });
    if (!conversation) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Conversation not found",
      });
    }
    // Agents are deleted softly from their setup (deleteAgent), so they can
    // be restored for 30 days; this hard delete is for History chats.
    if (conversation.isAgent) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          "Delete an agent from its setup, where it can be restored for 30 days.",
      });
    }

    // Atomic: delete + re-point the active pointer together, so a concurrent
    // reader can't observe an activeConversationId pointing at a deleted row.
    // Any tasks that belong to the chat go with it: left behind, they would
    // fail every run looking for a thread that no longer exists.
    const ownedJobs = await db.cronJob.findMany({
      where: { instanceId: instance.id, conversationId: conversation.id },
      select: { id: true },
    });
    await Promise.all(
      ownedJobs.map((job) =>
        cancelScheduledFire(job.id).catch(() => undefined),
      ),
    );

    const result = await db.$transaction(async (tx) => {
      await tx.cronJob.deleteMany({
        where: { instanceId: instance.id, conversationId: conversation.id },
      });
      // Cascade-deletes the conversation's messages.
      await tx.conversation.delete({ where: { id: conversation.id } });

      // If the deleted session was active, fall back to the most recent
      // remaining one (creating a fresh one if none remain), so there's always
      // an active session.
      let activeConversationId = instance.activeConversationId;
      if (activeConversationId === conversation.id) {
        const next = await tx.conversation.findFirst({
          // Never a thread: threads are reached through their parent chat.
          where: {
            instanceId: instance.id,
            deletedAt: null,
            threadParentId: null,
          },
          select: { id: true },
          orderBy: { lastMessageAt: "desc" },
        });
        activeConversationId =
          next?.id ??
          (
            await tx.conversation.create({
              data: { instanceId: instance.id, title: "New chat" },
              select: { id: true },
            })
          ).id;
        await tx.composioClawInstance.update({
          where: { id: instance.id },
          data: { activeConversationId },
        });
      }

      return { id: conversation.id, activeConversationId };
    });
    // A deleted agent leaves the Standup room.
    syncStandupRoomMembers(instance.id);
    return result;
  });
