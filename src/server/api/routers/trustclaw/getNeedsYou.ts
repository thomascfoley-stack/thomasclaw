import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";

// Everything the user's agents have flagged and not yet had cleared.
export const getNeedsYou = protectedProcedure.query(async ({ ctx }) => {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: ctx.session.user.id },
    select: { id: true },
  });
  if (!instance) return { flags: [] };

  const flags = await db.agentFlag.findMany({
    // A deleted agent's flags wait with it and come back on restore.
    where: {
      instanceId: instance.id,
      resolvedAt: null,
      conversation: { deletedAt: null },
    },
    select: {
      id: true,
      title: true,
      detail: true,
      createdAt: true,
      conversation: {
        select: {
          id: true,
          title: true,
          agentRole: true,
          agentColor: true,
          agentShape: true,
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return { flags };
});
