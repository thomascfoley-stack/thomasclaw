import { protectedProcedure } from "~/server/api/trpc";
import {
  deleteKnowledgeSourceRow,
  instanceIdForUser,
} from "./knowledge-service";
import { knowledgeSourceIdInput } from "./knowledgeSourceId.schema";

export const deleteKnowledgeSource = protectedProcedure
  .input(knowledgeSourceIdInput)
  .mutation(async ({ ctx, input }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    await deleteKnowledgeSourceRow(instanceId, input.id);
    return { ok: true as const };
  });
