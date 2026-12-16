import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { disconnectOwnIndex } from "~/server/memory";
import { recordActivity } from "./activity-memory";
import { clearHydraApiKeyInput } from "./clearHydraApiKey.schema";

export const clearHydraApiKey = protectedProcedure
  .input(clearHydraApiKeyInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Agent instance not found.",
      });
    }
    const { leftCollection } = await disconnectOwnIndex(instance.id, input);
    recordActivity(instance.id, {
      kind: "integration",
      title: "Removed the HydraDB API key",
    });
    return { ok: true as const, leftCollection };
  });
