import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  instanceOwner,
  moveBucket,
  withOwnerTransaction,
} from "~/server/memory";
import { recordActivity } from "./activity-memory";
import { DEFAULT_MEMORY_BUCKET } from "./memory-buckets";

export const deleteBucket = protectedProcedure
  .input(z.object({ id: z.string() }))
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }

    const bucket = await db.memoryBucket.findFirst({
      where: { id: input.id, instanceId: instance.id },
      select: { id: true, slug: true },
    });
    if (!bucket) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Bucket not found" });
    }
    if (bucket.slug === DEFAULT_MEMORY_BUCKET) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "The General bucket is the default and can't be deleted.",
      });
    }

    // Reassign this bucket's memories and knowledge sources to General so
    // nothing is orphaned, and reset the active bucket if it was pointing here.
    await withOwnerTransaction(instanceOwner(instance.id), async (tx) => {
      await moveBucket(instance.id, bucket.slug, DEFAULT_MEMORY_BUCKET, tx);
      await tx.memory.updateMany({
        where: { instanceId: instance.id, category: bucket.slug },
        data: { category: DEFAULT_MEMORY_BUCKET },
      });
      await tx.knowledgeSource.updateMany({
        where: { instanceId: instance.id, bucketSlug: bucket.slug },
        data: { bucketSlug: DEFAULT_MEMORY_BUCKET },
      });
      await tx.composioClawInstance.updateMany({
        where: { id: instance.id, activeMemoryBucket: bucket.slug },
        data: { activeMemoryBucket: DEFAULT_MEMORY_BUCKET },
      });
      // Chats set to this bucket go back to following the default.
      await tx.conversation.updateMany({
        where: { instanceId: instance.id, memoryBucket: bucket.slug },
        data: { memoryBucket: null },
      });
      await tx.memoryBucket.deleteMany({ where: { id: bucket.id } });
    });
    recordActivity(instance.id, {
      kind: "memory",
      title: `Deleted memory bucket "${bucket.slug}" (its memories moved to General)`,
    });

    return { ok: true as const };
  });
