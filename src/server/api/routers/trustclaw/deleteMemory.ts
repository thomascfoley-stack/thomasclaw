import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import { HydraError } from "~/server/clients/hydradb";
import { removeMemory } from "./agent/tools/hydra-memory";

export const deleteMemory = protectedProcedure
  .input(z.object({ id: z.string().min(1) }))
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

    // Deleting as this instance is what scopes this to the caller's memories.
    // One that is gone already is fine.
    let deleted: boolean;
    try {
      deleted = await removeMemory(instance.id, input.id);
    } catch (err) {
      if (err instanceof HydraError && err.status === 409) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "That memory is still being saved - try again in a moment.",
        });
      }
      if (err instanceof Error && /timeout|aborted/i.test(err.message)) {
        throw new TRPCError({
          code: "TIMEOUT",
          message:
            "Memory took too long to answer. A memory saved a moment ago can take a few seconds to delete, so try again shortly.",
        });
      }
      throw new TRPCError({
        code: "BAD_GATEWAY",
        message: `Couldn't delete that memory: ${
          err instanceof Error ? err.message : "unknown error"
        }`,
      });
    }

    if (deleted) {
      recordActivity(instance.id, {
        kind: "memory",
        title: "Deleted a memory",
      });
    }
    return { deleted };
  });
