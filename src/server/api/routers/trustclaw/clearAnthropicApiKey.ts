import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";

export const clearAnthropicApiKey = protectedProcedure.mutation(
  async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const instance = await db.composioClawInstance.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Agent instance not found.",
      });
    }
    await db.composioClawInstance.update({
      where: { userId },
      data: { anthropicApiKey: null },
    });
    recordActivity(instance.id, {
      kind: "integration",
      title: "Removed the Anthropic API key",
    });
    return { ok: true as const };
  },
);
