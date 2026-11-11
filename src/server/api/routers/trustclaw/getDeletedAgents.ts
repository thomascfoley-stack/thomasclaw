import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { agentPurgeAt } from "./agent/agent-lifecycle";

// The user's deleted agents still inside their restore window.
export const getDeletedAgents = protectedProcedure.query(async ({ ctx }) => {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: ctx.session.user.id },
    select: { id: true },
  });
  if (!instance) return { agents: [] };

  const rows = await db.conversation.findMany({
    where: { instanceId: instance.id, isAgent: true, deletedAt: { not: null } },
    select: {
      id: true,
      title: true,
      agentRole: true,
      agentColor: true,
      agentShape: true,
      deletedAt: true,
      deletedJobIds: true,
    },
    orderBy: { deletedAt: "desc" },
    take: 100,
  });
  return {
    agents: rows.flatMap(({ deletedAt, deletedJobIds, ...agent }) =>
      deletedAt
        ? [
            {
              ...agent,
              deletedAt,
              purgeAt: agentPurgeAt(deletedAt),
              // Jobs a restore turns back on.
              resumes: deletedJobIds.length,
            },
          ]
        : [],
    ),
  };
});
