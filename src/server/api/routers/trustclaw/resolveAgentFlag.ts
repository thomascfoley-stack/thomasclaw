import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";

// The user dealt with something an agent flagged.
export const resolveAgentFlag = protectedProcedure
  .input(z.object({ id: z.string().min(1) }))
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }
    const resolved = await db.agentFlag.updateMany({
      where: { id: input.id, instanceId: instance.id, resolvedAt: null },
      data: { resolvedAt: new Date() },
    });
    return { resolved: resolved.count > 0 };
  });
