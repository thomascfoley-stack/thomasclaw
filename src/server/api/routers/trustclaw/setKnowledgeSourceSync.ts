import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  findOwnedSource,
  instanceIdForUser,
  knowledgeSourceSelect,
} from "./knowledge-service";
import { setKnowledgeSourceSyncInput } from "./setKnowledgeSourceSync.schema";

export const setKnowledgeSourceSync = protectedProcedure
  .input(setKnowledgeSourceSyncInput)
  .mutation(async ({ ctx, input }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    const row = await findOwnedSource(instanceId, input.id);
    if (row.kind !== "url") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Only links can be kept in sync automatically.",
      });
    }
    return db.knowledgeSource.update({
      where: { id: row.id },
      data: { syncDaily: input.syncDaily },
      select: knowledgeSourceSelect,
    });
  });
