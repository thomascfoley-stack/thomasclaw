import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import { NO_PERSONALITY } from "./agent/chat-agent";
import { setConversationAgentInput } from "./setConversationAgent.schema";

export const setConversationAgent = protectedProcedure
  .input(setConversationAgentInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }
    const conversation = await db.conversation.findFirst({
      where: { id: input.id, instanceId: instance.id },
      select: { id: true, title: true },
    });
    if (!conversation) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Conversation not found",
      });
    }

    if (input.personalityId) {
      const owned = await db.personality.findFirst({
        where: { id: input.personalityId, instanceId: instance.id },
        select: { id: true },
      });
      if (!owned) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "That personality doesn't exist.",
        });
      }
    }
    if (input.memoryBucket) {
      const bucket = await db.memoryBucket.findFirst({
        where: { slug: input.memoryBucket, instanceId: instance.id },
        select: { id: true },
      });
      if (!bucket) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "That memory bucket doesn't exist.",
        });
      }
    }

    const updated = await db.conversation.update({
      where: { id: conversation.id },
      data: {
        ...(input.personalityId !== undefined && {
          personalityId: input.personalityId ?? NO_PERSONALITY,
        }),
        ...(input.memoryBucket && { memoryBucket: input.memoryBucket }),
      },
      select: { id: true, personalityId: true, memoryBucket: true },
    });
    recordActivity(instance.id, {
      kind: "conversation",
      key: `chat_agent_${conversation.id}`,
      title: `Changed how "${conversation.title}" is set up`,
      text: [
        input.personalityId !== undefined
          ? `personality → ${input.personalityId ?? "none"}`
          : null,
        input.memoryBucket ? `memory bucket → ${input.memoryBucket}` : null,
      ]
        .filter(Boolean)
        .join(", "),
    });
    return updated;
  });
