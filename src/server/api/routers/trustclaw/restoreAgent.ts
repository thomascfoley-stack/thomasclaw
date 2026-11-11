import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { scheduleNextFire } from "~/server/clients/qstash";
import { recordActivity } from "./activity-memory";
import { agentLabel } from "./agent/agent-identity";
import { planAgentRestore } from "./agent/agent-lifecycle";
import { computeNextRunSafe } from "./agent/tools/cron-utils";
import { syncStandupRoomMembers } from "~/server/agents/standup/room";

// Brings a deleted agent back, opens it, and turns back on only the jobs
// and heartbeat that were running when it was deleted.
export const restoreAgent = protectedProcedure
  .input(z.object({ id: z.string().min(1) }))
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }
    const agent = await db.conversation.findFirst({
      where: {
        id: input.id,
        instanceId: instance.id,
        isAgent: true,
        deletedAt: { not: null },
      },
      select: { id: true, title: true, agentRole: true, deletedJobIds: true },
    });
    if (!agent) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "That agent is gone for good or was already restored.",
      });
    }

    const jobs = await db.cronJob.findMany({
      where: {
        instanceId: instance.id,
        conversationId: agent.id,
        id: { in: agent.deletedJobIds },
      },
      select: {
        id: true,
        kind: true,
        enabled: true,
        expression: true,
        timezone: true,
      },
    });
    const resume = new Set(planAgentRestore(agent.deletedJobIds, jobs));
    const resumed = jobs
      .filter((job) => resume.has(job.id))
      .map((job) => ({
        id: job.id,
        nextRunAt: computeNextRunSafe(job.expression, job.timezone),
      }));

    await db.$transaction(async (tx) => {
      const restored = await tx.conversation.updateMany({
        where: {
          id: agent.id,
          instanceId: instance.id,
          deletedAt: { not: null },
        },
        data: { deletedAt: null, deletedJobIds: [] },
      });
      if (restored.count === 0) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "That agent is gone for good or was already restored.",
        });
      }
      for (const job of resumed) {
        await tx.cronJob.updateMany({
          where: { id: job.id, instanceId: instance.id, enabled: false },
          data: {
            enabled: true,
            nextRunAt: job.nextRunAt,
            consecutiveFailures: 0,
            retryAttempt: 0,
            lastError: null,
          },
        });
      }
      await tx.composioClawInstance.update({
        where: { id: instance.id },
        data: { activeConversationId: agent.id },
      });
    });

    await Promise.all(
      resumed.map((job) => scheduleNextFire(job.id, job.nextRunAt)),
    );
    // A restored agent is back in the Standup room.
    syncStandupRoomMembers(instance.id);
    recordActivity(instance.id, {
      kind: "conversation",
      key: `agent_${agent.id}`,
      title: `Restored the agent ${agentLabel(agent.title, agent.agentRole)}`,
    });
    return { id: agent.id, resumed: resumed.length };
  });
