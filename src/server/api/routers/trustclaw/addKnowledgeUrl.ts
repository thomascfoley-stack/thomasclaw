import { protectedProcedure } from "~/server/api/trpc";
import { ingestUrl, instanceIdForUser } from "./knowledge-service";
import { addKnowledgeUrlInput } from "./addKnowledgeUrl.schema";

export const addKnowledgeUrl = protectedProcedure
  .input(addKnowledgeUrlInput)
  .mutation(async ({ ctx, input }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    return ingestUrl({
      instanceId,
      bucketSlug: input.bucket,
      url: input.url,
      syncDaily: input.syncDaily,
    });
  });
