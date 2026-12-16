import { protectedProcedure } from "~/server/api/trpc";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { getKnowledgeSourcesInput } from "./getKnowledgeSources.schema";
import {
  instanceIdForUser,
  listKnowledgeSources,
  refreshPendingStatuses,
} from "./knowledge-service";

export const getKnowledgeSources = protectedProcedure
  .input(getKnowledgeSourcesInput)
  .query(async ({ ctx, input }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);

    // Nudge anything still indexing forward before listing, so polling the
    // list is all the client needs to watch a source reach "completed".
    await refreshPendingStatuses(instanceId);

    return {
      // Only HydraDB keeps the original of a file.
      keepsOriginals: isHydraConfigured(),
      ...(await listKnowledgeSources(instanceId, input.limit)),
    };
  });
