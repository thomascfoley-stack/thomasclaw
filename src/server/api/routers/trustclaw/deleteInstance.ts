import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { purgeInstanceCompanyCopies } from "~/server/knowledge/sources/company-share";
import { disconnectOwnIndex } from "~/server/memory";
import { deleteInstanceInput } from "./deleteInstance.schema";
import { purgeInstanceFromHydra } from "./hydra-purge";

const COMPANY_PURGE_BUDGET_MS = 30_000;

export const deleteInstance = protectedProcedure
  .input(deleteInstanceInput)
  .mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;

    // Memories and knowledge live in HydraDB, not Neon - erase them there first
    // (while the knowledge rows that name them still exist). Best-effort.
    const existing = await db.composioClawInstance.findUnique({
      where: { userId },
      select: { id: true },
    });
    // The copy in their own HydraDB that couldn't be deleted, for them to do it:
    // nothing here knows its name afterwards.
    let leftCollection: string | null = null;
    if (existing) {
      if (input.deleteCopy) {
        ({ leftCollection } = await disconnectOwnIndex(existing.id, input));
      }
      await purgeInstanceFromHydra(existing.id);
      // What the account's sources shared lives in the company brain's
      // collection, not the instance's, so it goes id by id before the ledger
      // naming it cascades away.
      await purgeInstanceCompanyCopies(
        existing.id,
        Date.now() + COMPANY_PURGE_BUDGET_MS,
      ).catch((error: unknown) => {
        console.error(
          "[hydra-purge] company brain copies not removed:",
          error instanceof Error ? error.message : error,
        );
      });
    }

    return db.$transaction(async (tx) => {
      const instance = await tx.composioClawInstance.findUnique({
        where: { userId },
        select: { id: true },
      });

      if (!instance) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Claw instance not found",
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

      return { success: true, leftCollection };
    });
  });
