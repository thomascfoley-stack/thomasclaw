import { protectedProcedure } from "~/server/api/trpc";
import { recordActivity } from "./activity-memory";
import { ingestUrl, instanceIdForUser } from "./knowledge-service";
import { addKnowledgeUrlInput } from "./addKnowledgeUrl.schema";

export const addKnowledgeUrl = protectedProcedure
  .input(addKnowledgeUrlInput)
  .mutation(async ({ ctx, input }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    const source = await ingestUrl({
      instanceId,
      bucketSlug: input.bucket,
      url: input.url,
      syncDaily: input.syncDaily,
    });
    recordActivity(instanceId, {
      kind: "knowledge",
      title: `Added a web link to knowledge (${input.bucket})`,
      url: input.url,
      text: input.syncDaily ? "Kept in sync daily." : undefined,
    });
    return source;
  });
