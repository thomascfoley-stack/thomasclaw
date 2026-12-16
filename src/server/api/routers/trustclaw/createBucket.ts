import { randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { Prisma } from "~/generated/prisma/client";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import { ensureBucketsSeeded } from "./bucket-service";
import {
  instanceOwner,
  moveBucket,
  withOwnerTransaction,
} from "~/server/memory";
import { DEFAULT_MEMORY_BUCKET, slugifyBucket } from "./memory-buckets";
import { createBucketInput } from "./createBucket.schema";
import {
  hydraCollectionFor,
  hydraListMemories,
  isHydraConfigured,
} from "~/server/clients/hydradb";

// Deleting a bucket leaves its tag on the memories in HydraDB (they read as
// General). Re-using that slug for a new bucket would silently pull them all
// back in, so a slug HydraDB still carries gets a numeric suffix instead.
async function freshBucketSlug(
  instanceId: string,
  slug: string,
): Promise<string> {
  if (!isHydraConfigured()) return slug;
  const collection = hydraCollectionFor(instanceId);
  for (let n = 1; n <= 20; n++) {
    const candidate = n === 1 ? slug : `${slug.slice(0, 36)}-${n}`;
    try {
      const { items } = await hydraListMemories({
        collection,
        page: 1,
        pageSize: 1,
        bucket: candidate,
      });
      const taken = items.some((m) => m.bucket === candidate);
      const inNeon =
        n > 1 &&
        (await db.memoryBucket.findUnique({
          where: { instanceId_slug: { instanceId, slug: candidate } },
          select: { id: true },
        }));
      if (!taken && !inNeon) return candidate;
    } catch (err) {
      // Can't tell whether old memories carry this slug. Don't block bucket
      // creation on HydraDB - use a slug nothing can already be tagged with.
      console.error(
        "[createBucket] slug check failed",
        err instanceof Error ? err.message : err,
      );
      return uniqueSlug(slug);
    }
  }
  return uniqueSlug(slug);
}

function uniqueSlug(slug: string): string {
  return `${slug.slice(0, 32)}-${randomBytes(3).toString("hex")}`;
}

// A slug has no letters but a to z, so a name in another script leaves nothing
// of itself in it, or no more than another bucket's name does.
function slugFor(label: string): string {
  const slug = slugifyBucket(label);
  return /(?![a-z0-9])[\p{L}\p{N}]/iu.test(label)
    ? uniqueSlug(slug || "bucket")
    : slug;
}

export const createBucket = protectedProcedure
  .input(createBucketInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }
    await ensureBucketsSeeded(instance.id);

    const baseSlug = slugFor(input.label);
    if (!baseSlug) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Give the bucket a name with at least one letter or number.",
      });
    }

    // The slug can differ from the name (a re-created bucket gets a suffix),
    // so check the visible name too - two buckets called "Work" is a bug.
    const existing = await db.memoryBucket.findFirst({
      where: {
        instanceId: instance.id,
        OR: [
          { slug: baseSlug },
          { label: { equals: input.label.trim(), mode: "insensitive" } },
        ],
      },
      select: { id: true },
    });
    if (existing) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `A bucket named "${input.label}" already exists.`,
      });
    }

    const slug = await freshBucketSlug(instance.id, baseSlug);

    try {
      const owner = instanceOwner(instance.id);
      const bucket = await withOwnerTransaction(owner, async (tx) => {
        // What was saved to a bucket of this name while it was being deleted
        // reads as General, and stays there.
        await moveBucket(instance.id, slug, DEFAULT_MEMORY_BUCKET, tx);
        await tx.knowledgeSource.updateMany({
          where: { instanceId: instance.id, bucketSlug: slug },
          data: { bucketSlug: DEFAULT_MEMORY_BUCKET },
        });
        return tx.memoryBucket.create({
          data: {
            instanceId: instance.id,
            slug,
            label: input.label,
            description: input.description ?? null,
            alwaysInject: input.alwaysInject,
            isSystem: false,
          },
          select: {
            id: true,
            slug: true,
            label: true,
            description: true,
            alwaysInject: true,
            isSystem: true,
          },
        });
      });
      recordActivity(instance.id, {
        kind: "memory",
        key: `bucket_${bucket.id}`,
        title: `Created memory bucket "${bucket.label}"`,
        text: bucket.description ?? undefined,
      });
      return bucket;
    } catch (err) {
      // Check-then-create race: a concurrent create with the same slug lands
      // here as a unique violation - surface it as the same friendly CONFLICT.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `A bucket named "${input.label}" already exists.`,
        });
      }
      throw err;
    }
  });
