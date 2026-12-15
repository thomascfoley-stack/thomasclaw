import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { DEFAULT_AGENT_LOOK, formatAgentLook } from "./agent/agent-identity";
import { deleteAvatarInput } from "./deleteAvatar.schema";

// Deletes an uploaded avatar for good. Agents that wore it go back to the
// look a new agent starts with.
export const deleteAvatar = protectedProcedure
  .input(deleteAvatarInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }
    const { count } = await db.customAvatar.deleteMany({
      where: { id: input.id, instanceId: instance.id },
    });
    if (count === 0) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Avatar not found" });
    }
    const reset = await db.conversation.updateMany({
      where: {
        instanceId: instance.id,
        agentShape: formatAgentLook({ kind: "custom", id: input.id }),
      },
      data: { agentShape: DEFAULT_AGENT_LOOK },
    });
    return { agentsReset: reset.count };
  });
