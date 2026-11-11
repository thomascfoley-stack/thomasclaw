import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";

// A deleted agent's paused jobs stay with it until it is restored or
// purged, and are hidden with it: from the task list, the schedule tool
// and the Bot Office.
export async function deletedAgentIds(instanceId: string): Promise<string[]> {
  const rows = await db.conversation.findMany({
    where: { instanceId, isAgent: true, deletedAt: { not: null } },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

// SQL's NOT IN drops NULLs, so jobs without an agent are kept explicitly.
export function notOnDeletedAgents(
  agentIds: readonly string[],
): Prisma.CronJobWhereInput {
  if (agentIds.length === 0) return {};
  return {
    OR: [
      { conversationId: null },
      { conversationId: { notIn: [...agentIds] } },
    ],
  };
}
