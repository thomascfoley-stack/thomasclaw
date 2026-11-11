import { db } from "~/server/clients/db";
import { cancelScheduledFire } from "~/server/clients/qstash";
import { agentPurgeCutoff } from "./agent/agent-lifecycle";
import { forgetAgentProfile } from "./agent/agent-profile-service";

const PURGE_BATCH = 50;

// Deleted agents past their 30-day restore window go for good: the chat
// (its messages and flags cascade), its jobs with their pending QStash
// fires, its seat in group chats and any active pointer to it. Run by the
// daily cron sweep and the worker. Never throws; one agent's failure is
// logged and the rest still go.
export async function purgeDeletedAgents(
  now: Date,
): Promise<{ purged: number }> {
  const cutoff = agentPurgeCutoff(now);
  const expired = await db.conversation
    .findMany({
      where: { isAgent: true, deletedAt: { lt: cutoff } },
      select: { id: true, instanceId: true },
      orderBy: { deletedAt: "asc" },
      take: PURGE_BATCH,
    })
    .catch((error: Error) => {
      console.error(`[agents/purge] listing failed: ${error.message}`);
      return [];
    });

  let purged = 0;
  for (const agent of expired) {
    try {
      const jobs = await db.cronJob.findMany({
        where: { instanceId: agent.instanceId, conversationId: agent.id },
        select: { id: true },
      });
      // Before the rows go: the cancel needs each job's stored message id.
      await Promise.all(
        jobs.map((job) => cancelScheduledFire(job.id).catch(() => undefined)),
      );
      const gone = await db.$transaction(async (tx) => {
        // Conditional: an agent restored in the meantime stays.
        const deleted = await tx.conversation.deleteMany({
          where: { id: agent.id, isAgent: true, deletedAt: { lt: cutoff } },
        });
        if (deleted.count === 0) return false;
        await tx.cronJob.deleteMany({
          where: { instanceId: agent.instanceId, conversationId: agent.id },
        });
        await tx.$executeRaw`
          UPDATE composio_claw_conversation
          SET "memberIds" = array_remove("memberIds", ${agent.id})
          WHERE "instanceId" = ${agent.instanceId}
            AND ${agent.id} = ANY("memberIds")
        `;
        await tx.composioClawInstance.updateMany({
          where: { id: agent.instanceId, activeConversationId: agent.id },
          data: { activeConversationId: null },
        });
        return true;
      });
      if (gone) {
        purged++;
        // Its profile text lives in HydraDB (the bookkeeping row and its
        // handoffs cascaded with the chat).
        void forgetAgentProfile(agent.instanceId, agent.id);
      }
    } catch (error) {
      console.error(
        `[agents/purge] agent ${agent.id} failed:`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  return { purged };
}
