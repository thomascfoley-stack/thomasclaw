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
import { applyEdit, describeEdit } from "~/server/agents/review/proposals";
import { clearProposalsFlag } from "~/server/agents/review/proposal-flag";
import { ensureTeamJobs } from "~/server/agents/jobs";
import { syncStandupRoomMembers } from "~/server/agents/standup/room";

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
        threadParentId: null,
        memberIds: { isEmpty: true },
        // A deleted agent is restored first, never edited.
        deletedAt: null,
      },
      select: { id: true, agentInstructions: true },
    });
    if (!conversation) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Agent not found" });
    }

    const { heartbeat, accepted } = await db.$transaction(async (tx) => {
      const proposal = input.proposalId
        ? await tx.agentInstructionProposal.findFirst({
            where: {
              id: input.proposalId,
              conversationId: conversation.id,
              status: "pending",
            },
            select: { id: true, kind: true, before: true, after: true },
          })
        : null;
      if (input.proposalId) {
        if (!proposal) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "That suggestion is no longer open.",
          });
        }
        const applied = applyEdit(conversation.agentInstructions, proposal);
        if (!applied.ok || applied.text !== input.instructions) {
          throw new TRPCError({
            code: "CONFLICT",
            message:
              "The instructions changed since this suggestion was made. Reload and try again.",
          });
        }
        await tx.agentInstructionProposal.update({
          where: { id: proposal.id },
          data: { status: "accepted", decidedAt: new Date() },
        });
      }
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
      const job = await setAgentHeartbeat(tx, {
        instanceId: instance.id,
        conversationId: conversation.id,
        enabled: input.heartbeat,
        schedule: {
          everyHours: input.heartbeatEveryHours,
          workHours: input.heartbeatWorkHours,
        },
        timezone: input.timezone ?? instance.user.timezone,
      });
      return { heartbeat: job, accepted: proposal };
    });
    await syncHeartbeatFire(heartbeat);
    if (accepted) await clearProposalsFlag(conversation.id);
    ensureTeamJobs(instance.id, { timezone: input.timezone });
    syncStandupRoomMembers(instance.id);
    recordActivity(instance.id, {
      kind: "conversation",
      key: `agent_${conversation.id}`,
      title: accepted
        ? `Accepted ${input.name}'s suggestion to ${describeEdit(accepted)}`
        : `Updated the agent ${agentLabel(input.name, input.role)}`,
      text: input.instructions,
    });
    // Its name, role or instructions may have changed: rewrite its profile
    // (a no-op when none of them did).
    scheduleAgentProfileRefresh(instance.id, conversation.id);
    return { id: conversation.id };
  });
