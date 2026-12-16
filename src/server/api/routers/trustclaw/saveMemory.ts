import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { MemoryLimitError } from "~/server/memory";
import { recordActivity } from "./activity-memory";
import { DEFAULT_MEMORY_BUCKET } from "./memory-buckets";
import { storeMemory } from "./agent/tools/hydra-memory";
import { saveMemoryInput } from "./saveMemory.schema";

export const saveMemory = protectedProcedure
  .input(saveMemoryInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }

    let bucket = input.bucket ?? DEFAULT_MEMORY_BUCKET;
    if (bucket !== DEFAULT_MEMORY_BUCKET) {
      const exists = await db.memoryBucket.findFirst({
        where: { instanceId: instance.id, slug: bucket },
        select: { id: true },
      });
      if (!exists) bucket = DEFAULT_MEMORY_BUCKET;
    }

    try {
      const id = await storeMemory(instance.id, input.content, bucket, {
        id: input.id,
      });
      recordActivity(instance.id, { kind: "memory", title: "Saved a memory" });
      return { id, bucket };
    } catch (err) {
      // Already a sentence for the user.
      if (err instanceof MemoryLimitError) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: err.message,
        });
      }
      throw new TRPCError({
        code: "BAD_GATEWAY",
        message: `Couldn't save that memory: ${
          err instanceof Error ? err.message : "unknown error"
        }`,
      });
    }
  });
