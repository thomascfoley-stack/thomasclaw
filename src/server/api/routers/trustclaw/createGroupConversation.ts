import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import { stampFromDefaults } from "./agent/chat-agent";
import { createGroupConversationInput } from "./createGroupConversation.schema";

// A group chat: a chat whose members are other chats (agents). The group's
// own agent runs the room and asks the members (see system-prompt.ts).
export const createGroupConversation = protectedProcedure
  .input(createGroupConversationInput)
  .mutation(async ({ ctx, input }) => {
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

    const memberIds = [...new Set(input.memberIds)];
    // Members must be the caller's own ordinary chats: not a group (no
    // nesting).
    const members = await db.conversation.findMany({
      where: {
        instanceId: instance.id,
        id: { in: memberIds },
        kind: "chat",
        memberIds: { isEmpty: true },
        deletedAt: null,
        threadParentId: null,
      },
      select: { id: true, title: true },
    });
    if (members.length !== memberIds.length || members.length < 2) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Pick at least two of your own chats as members.",
      });
    }

    const group = await db.$transaction(async (tx) => {
      const created = await tx.conversation.create({
        data: {
          instanceId: instance.id,
          title: input.title,
          memberIds: members.map((member) => member.id),
          ...stampFromDefaults(instance),
        },
        select: { id: true, title: true, lastMessageAt: true },
      });
      await tx.composioClawInstance.update({
        where: { id: instance.id },
        data: { activeConversationId: created.id },
      });
      return created;
    });
    recordActivity(instance.id, {
      kind: "conversation",
      title: `Started a group chat "${group.title}"`,
      text: `Members: ${members.map((member) => member.title).join(", ")}`,
    });
    return group;
  });
