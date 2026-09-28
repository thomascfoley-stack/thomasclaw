import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  hydraCollectionFor,
  hydraListMemories,
  isHydraConfigured,
} from "~/server/clients/hydradb";
import { ensureBucketsSeeded } from "./bucket-service";
import {
  effectiveBucket,
  migrateLegacyMemories,
} from "./agent/tools/hydra-memory";
import { getMemoriesInput, memoryRow } from "./getMemories.schema";

// Memories live in HydraDB. Failures are reported (BAD_GATEWAY), not hidden:
// this list is where a broken memory layer should be visible.
export const getMemories = protectedProcedure
  .input(getMemoriesInput)
  .query(async ({ ctx, input }) => {
    if (!isHydraConfigured()) {
      return { configured: false, items: [], nextCursor: undefined };
    }

    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      return { configured: true, items: [], nextCursor: undefined };
    }

    const page = input.cursor ? Number(input.cursor) : 1;
    // First visit after the switch brings any old Neon memories across. A
    // failure is logged and retried later; the list still shows what HydraDB has.
    await migrateLegacyMemories(instance.id).catch((err: Error) => {
      console.error(
        `[memory] legacy migration failed for ${instance.id}:`,
        err.message,
      );
    });

    let result;
    try {
      result = await hydraListMemories({
        collection: hydraCollectionFor(instance.id),
        page,
        pageSize: input.limit,
      });
    } catch (err) {
      throw new TRPCError({
        code: "BAD_GATEWAY",
        message: `HydraDB couldn't list memories: ${
          err instanceof Error ? err.message : "unknown error"
        }`,
      });
    }

    await ensureBucketsSeeded(instance.id);
    const buckets = await db.memoryBucket.findMany({
      where: { instanceId: instance.id },
      select: { slug: true },
    });
    const known = new Set(buckets.map((b) => b.slug));

    const items = z.array(memoryRow).parse(
      result.items.map((item) => ({
        id: item.id,
        content: item.text.length > 0 ? item.text : "(untitled memory)",
        category: effectiveBucket(item.bucket, known),
        createdAt: item.timestamp ?? null,
      })),
    );

    return {
      configured: true,
      items,
      nextCursor: result.hasNext ? String(page + 1) : undefined,
    };
  });
