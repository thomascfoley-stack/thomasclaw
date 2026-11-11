import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import {
  agentLabel,
  formatAgentLook,
  parseAgentLook,
} from "./agent/agent-identity";
import { scheduleAgentProfileRefresh } from "./agent/agent-profile-service";
import { setAgentHeartbeat, syncHeartbeatFire } from "./agent-heartbeat";
import { updateAgentInput } from "./updateAgent.schema";

// Edits an agent's identity, instructions and heartbeat. Also how an
// existing chat is turned into an agent.
export const updateAgent = protectedProcedure
  .input(updateAgentInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true, user: { select: { timezone: true } } },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }
    const conversation = await db.conversation.findFirst({
      where: {
        id: input.id,
        instanceId: instance.id,
        kind: "chat",
        isQuick: false,
        memberIds: { isEmpty: true },
        // A deleted agent is restored first, never edited.
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!conversation) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Agent not found" });
    }

    const heartbeat = await db.$transaction(async (tx) => {
      await tx.conversation.update({
        where: { id: conversation.id },
        data: {
          title: input.name,
          isAgent: true,
          agentRole: input.role || null,
          agentColor: input.color,
          agentShape: formatAgentLook(parseAgentLook(input.look)),
          agentInstructions: input.instructions || null,
        },
      });
      return setAgentHeartbeat(tx, {
        instanceId: instance.id,
        conversationId: conversation.id,
        enabled: input.heartbeat,
        schedule: {
          everyHours: input.heartbeatEveryHours,
          workHours: input.heartbeatWorkHours,
        },
        timezone: input.timezone ?? instance.user.timezone,
      });
    });
    await syncHeartbeatFire(heartbeat);
    recordActivity(instance.id, {
      kind: "conversation",
      key: `agent_${conversation.id}`,
      title: `Updated the agent ${agentLabel(input.name, input.role)}`,
      text: input.instructions,
    });
    // Its name, role or instructions may have changed: rewrite its profile
    // (a no-op when none of them did).
    scheduleAgentProfileRefresh(instance.id, conversation.id);
    return { id: conversation.id };
  });
