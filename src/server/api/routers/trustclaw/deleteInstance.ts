import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { purgeInstanceFromHydra } from "./hydra-purge";

export const deleteInstance = protectedProcedure.mutation(async ({ ctx }) => {
  const userId = ctx.session.user.id;

  // Memories and knowledge live in HydraDB, not Neon - erase them there first
  // (while the knowledge rows that name them still exist). Best-effort.
  const existing = await db.composioClawInstance.findUnique({
    where: { userId },
    select: { id: true },
  });
  if (existing) await purgeInstanceFromHydra(existing.id);

  return db.$transaction(async (tx) => {
    const instance = await tx.composioClawInstance.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (!instance) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Claw by Composio instance not found",
      });
    }

    await tx.message.deleteMany({
      where: { instanceId: instance.id },
    });
    await tx.cronJob.deleteMany({
      where: { instanceId: instance.id },
    });
    await tx.$queryRaw`DELETE FROM composio_claw_memory WHERE "instanceId" = ${instance.id}`;
    await tx.composioClawInstance.delete({
      where: { id: instance.id },
    });
    // Stale wizard state would resume re-onboarding at a late step (telegram/
    // integrations) with no instance behind it - a permanent dead end.
    await tx.onboardingState.deleteMany({
      where: { userId },
    });

    return { success: true };
  });
});
