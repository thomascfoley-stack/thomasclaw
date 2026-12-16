import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import { stampFromDefaults } from "./agent/chat-agent";
import {
  agentLabel,
  formatAgentLook,
  parseAgentLook,
} from "./agent/agent-identity";
import { scheduleAgentProfileRefresh } from "./agent/agent-profile-service";
import { setAgentHeartbeat, syncHeartbeatFire } from "./agent-heartbeat";
import { createAgentInput } from "./createAgent.schema";
import { ensureTeamJobs } from "~/server/agents/jobs";
import { syncStandupRoomMembers } from "~/server/agents/standup/room";

// A named, long-lived agent: a chat with an identity, standing
// instructions and (by default) a heartbeat.
export const createAgent = protectedProcedure
  .input(createAgentInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: {
        id: true,
        activePersonalityId: true,
        activeMemoryBucket: true,
        user: { select: { timezone: true } },
      },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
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

    const { agent, heartbeat } = await db.$transaction(async (tx) => {
      const created = await tx.conversation.create({
        data: {
          instanceId: instance.id,
          title: input.name,
          isAgent: true,
          agentRole: input.role || null,
          agentColor: input.color,
          agentShape: formatAgentLook(parseAgentLook(input.look)),
          agentInstructions: input.instructions || null,
          ...stampFromDefaults(instance),
          ...(input.memoryBucket ? { memoryBucket: input.memoryBucket } : {}),
        },
        select: { id: true, title: true },
      });
      await tx.composioClawInstance.update({
        where: { id: instance.id },
        data: { activeConversationId: created.id },
      });
      const job = await setAgentHeartbeat(tx, {
        instanceId: instance.id,
        conversationId: created.id,
        enabled: input.heartbeat,
        schedule: {
          everyHours: input.heartbeatEveryHours,
          workHours: input.heartbeatWorkHours,
        },
        timezone: input.timezone ?? instance.user.timezone,
      });
      return { agent: created, heartbeat: job };
    });
    await syncHeartbeatFire(heartbeat);
    // The standup and weekly review, when on, start with the first agent.
    ensureTeamJobs(instance.id, { timezone: input.timezone });
    syncStandupRoomMembers(instance.id);
    recordActivity(instance.id, {
      kind: "conversation",
      key: `agent_${agent.id}`,
      title: `Created the agent ${agentLabel(input.name, input.role)}`,
      text: input.instructions,
    });
    // Its profile, so other agents know what it is for from the start.
    scheduleAgentProfileRefresh(instance.id, agent.id);
    return agent;
  });
