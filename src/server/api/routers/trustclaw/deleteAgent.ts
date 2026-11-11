import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { cancelScheduledFire } from "~/server/clients/qstash";
import { recordActivity } from "./activity-memory";
import { agentLabel } from "./agent/agent-identity";
import { agentPurgeAt, planAgentDelete } from "./agent/agent-lifecycle";
import { deleteAgentInput } from "./deleteAgent.schema";
import { syncStandupRoomMembers } from "~/server/agents/standup/room";

// Soft delete: the agent is hidden and stopped, its heartbeat paused, and
// its tasks paused with it, handed to another agent or left running in
// "Scheduled tasks". restoreAgent undoes it for 30 days; the daily sweep
// purges it after that (purge-deleted-agents.ts).
export const deleteAgent = protectedProcedure
  .input(deleteAgentInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true, activeConversationId: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }
    const agent = await db.conversation.findFirst({
      where: {
        id: input.id,
        instanceId: instance.id,
        isAgent: true,
        deletedAt: null,
      },
      select: { id: true, title: true, agentRole: true },
    });
    if (!agent) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Agent not found" });
    }

    let heirId: string | null = null;
    if (input.jobs === "handoff") {
      const heir =
        input.heirId && input.heirId !== agent.id
          ? await db.conversation.findFirst({
              where: {
                id: input.heirId,
                instanceId: instance.id,
                isAgent: true,
                deletedAt: null,
              },
              select: { id: true },
            })
          : null;
      if (!heir) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Pick another of your agents to take the tasks over.",
        });
      }
      heirId = heir.id;
    }

    const jobs = await db.cronJob.findMany({
      where: { instanceId: instance.id, conversationId: agent.id },
      select: { id: true, kind: true, enabled: true },
    });
    const plan = planAgentDelete(jobs, input.jobs);
    const deletedAt = new Date();

    const activeConversationId = await db.$transaction(async (tx) => {
      // Conditional, so a second delete of the same agent changes nothing.
      const marked = await tx.conversation.updateMany({
        where: { id: agent.id, instanceId: instance.id, deletedAt: null },
        data: { deletedAt, deletedJobIds: plan.resumeOnRestore },
      });
      if (marked.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Agent not found" });
      }
      if (plan.pause.length > 0) {
        await tx.cronJob.updateMany({
          where: { id: { in: plan.pause }, instanceId: instance.id },
          data: {
            enabled: false,
            nextRunAt: null,
            lockedAt: null,
            lockedBy: null,
            retryAttempt: 0,
          },
        });
      }
      if (plan.move.length > 0) {
        await tx.cronJob.updateMany({
          where: { id: { in: plan.move }, instanceId: instance.id },
          data: { conversationId: heirId },
        });
      }

      // Never leave the active pointer on a chat that can't be opened.
      if (instance.activeConversationId !== agent.id) {
        return instance.activeConversationId;
      }
      const next =
        (await tx.conversation.findFirst({
          where: { instanceId: instance.id, deletedAt: null },
          select: { id: true },
          orderBy: { lastMessageAt: "desc" },
        })) ??
        (await tx.conversation.create({
          data: { instanceId: instance.id, title: "New chat" },
          select: { id: true },
        }));
      await tx.composioClawInstance.update({
        where: { id: instance.id },
        data: { activeConversationId: next.id },
      });
      return next.id;
    });

    // After the commit: the pending QStash fire of every paused job.
    await Promise.all(
      plan.pause.map((jobId) =>
        cancelScheduledFire(jobId).catch(() => undefined),
      ),
    );
    // A deleted agent leaves the Standup room.
    syncStandupRoomMembers(instance.id);
    recordActivity(instance.id, {
      kind: "conversation",
      key: `agent_${agent.id}`,
      title: `Deleted the agent ${agentLabel(agent.title, agent.agentRole)}`,
      text:
        plan.move.length > 0
          ? `${plan.move.length} scheduled task(s) ${heirId ? "handed to another agent" : "moved to Scheduled tasks"}.`
          : undefined,
    });
    return {
      id: agent.id,
      activeConversationId,
      purgeAt: agentPurgeAt(deletedAt),
      paused: plan.pause.length,
      moved: plan.move.length,
    };
  });
