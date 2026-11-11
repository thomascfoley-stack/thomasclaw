import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { stampFromDefaults } from "./agent/chat-agent";

// The one scratch thread for questions that aren't worth an agent: opened
// (and created the first time) from the roster.
export const openQuickChat = protectedProcedure.mutation(async ({ ctx }) => {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: ctx.session.user.id },
    select: {
      id: true,
      activePersonalityId: true,
      activeMemoryBucket: true,
    },
  });
  if (!instance) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
  }
  return db.$transaction(async (tx) => {
    const quick =
      (await tx.conversation.findFirst({
        where: { instanceId: instance.id, isQuick: true },
        select: { id: true },
        orderBy: { createdAt: "asc" },
      })) ??
      (await tx.conversation.create({
        data: {
          instanceId: instance.id,
          title: "Quick chat",
          isQuick: true,
          ...stampFromDefaults(instance),
        },
        select: { id: true },
      }));
    await tx.composioClawInstance.update({
      where: { id: instance.id },
      data: { activeConversationId: quick.id },
    });
    return quick;
  });
});
