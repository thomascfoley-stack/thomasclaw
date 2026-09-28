import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { isHydraConfigured } from "~/server/clients/hydradb";
import {
  instanceIdForUser,
  knowledgeSourceSelect,
  refreshPendingStatuses,
} from "./knowledge-service";

export const getKnowledgeSources = protectedProcedure.query(async ({ ctx }) => {
  const instanceId = await instanceIdForUser(ctx.session.user.id);

  // Nudge anything still indexing forward before listing, so polling the
  // list is all the client needs to watch a source reach "completed".
  await refreshPendingStatuses(instanceId);

  const sources = await db.knowledgeSource.findMany({
    where: { instanceId },
    select: knowledgeSourceSelect,
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  return { configured: isHydraConfigured(), sources };
});
