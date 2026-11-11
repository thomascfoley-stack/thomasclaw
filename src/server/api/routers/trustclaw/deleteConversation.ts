import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { cancelScheduledFire } from "~/server/clients/qstash";
import { forgetAgentProfile } from "./agent/agent-profile-service";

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
      select: { id: true },
    });
    if (!conversation) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Conversation not found",
      });
    }

    // Atomic: delete + re-point the active pointer together, so a concurrent
    // reader can't observe an activeConversationId pointing at a deleted row.
    // An agent's tasks and heartbeat go with it: left behind, they would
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

    const deleted = await db.$transaction(async (tx) => {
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
          where: { instanceId: instance.id },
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
    // An agent's profile lives in HydraDB, so it is removed there (its
    // handoffs and profile bookkeeping cascade with the row).
    void forgetAgentProfile(instance.id, conversation.id);
    return deleted;
  });
