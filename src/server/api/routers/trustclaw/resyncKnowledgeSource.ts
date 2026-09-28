import { protectedProcedure } from "~/server/api/trpc";
import { instanceIdForUser, resyncUrlSource } from "./knowledge-service";
import { knowledgeSourceIdInput } from "./knowledgeSourceId.schema";

export const resyncKnowledgeSource = protectedProcedure
  .input(knowledgeSourceIdInput)
  .mutation(async ({ ctx, input }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    return resyncUrlSource(instanceId, input.id);
  });
