import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import { DEFAULT_MEMORY_BUCKET } from "./memory-buckets";
import { saveMemory as storeInBucket } from "./agent/tools/memory-save";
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
      const id = await storeInBucket(instance.id, input.content, bucket);
      recordActivity(instance.id, { kind: "memory", title: "Saved a memory" });
      return { id, bucket };
    } catch (err) {
      // Memory is off here: already a sentence for the user.
      if (err instanceof TRPCError) throw err;
      throw new TRPCError({
        code: "BAD_GATEWAY",
        message: `Couldn't save that memory: ${
          err instanceof Error ? err.message : "unknown error"
        }`,
      });
    }
  });
