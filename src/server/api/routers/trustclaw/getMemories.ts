import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  hydraCollectionFor,
  hydraListMemories,
  hydraQuery,
  HYDRA_MAX_LIST_PAGE_SIZE,
  isHydraConfigured,
  type HydraMemoryItem,
} from "~/server/clients/hydradb";
import { ensureBucketsSeeded } from "./bucket-service";
import {
  effectiveBucket,
  migrateLegacyMemories,
  searchMemories,
} from "./agent/tools/hydra-memory";
import { DEFAULT_MEMORY_BUCKET } from "./memory-buckets";
import { getMemoriesInput, memoryRow } from "./getMemories.schema";

const SEARCH_RESULTS = 40;
// HydraDB pages a filtered list may read in one request before handing the
// rest to "Load more".
const BUCKET_SCAN_PAGES = 5;

function hydraFailure(action: string, err: unknown): TRPCError {
  return new TRPCError({
    code: "BAD_GATEWAY",
    message: `HydraDB couldn't ${action}: ${
      err instanceof Error ? err.message : "unknown error"
    }`,
  });
}

// Memories live in HydraDB. Failures are reported (BAD_GATEWAY), not hidden:
// this list is where a broken memory layer should be visible.
export const getMemories = protectedProcedure
  .input(getMemoriesInput)
  .query(async ({ ctx, input }) => {
    if (!isHydraConfigured()) {
      return {
        configured: false,
        items: [],
        nextCursor: undefined,
        total: null,
      };
    }

    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      return {
        configured: true,
        items: [],
        nextCursor: undefined,
        total: null,
      };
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

    await ensureBucketsSeeded(instance.id);
    const buckets = await db.memoryBucket.findMany({
      where: { instanceId: instance.id },
      select: { slug: true },
    });
    const known = new Set(buckets.map((b) => b.slug));
    const collection = hydraCollectionFor(instance.id);
    const wanted = input.bucket;

    // A search is one ranked page: HydraDB's relevance order, no cursor.
    if (input.query) {
      let hits: Array<{ id?: string; content: string; bucket: string }>;
      try {
        hits = wanted
          ? await searchMemories({
              instanceId: instance.id,
              query: input.query,
              buckets: [wanted],
              limit: SEARCH_RESULTS,
            })
          : (
              await hydraQuery({
                query: input.query,
                type: "memory",
                collection,
                maxResults: SEARCH_RESULTS,
              })
            ).hits.map((h) => ({
              id: h.sourceId,
              content: h.content,
              bucket: effectiveBucket(h.bucket, known),
            }));
      } catch (err) {
        throw hydraFailure("search memories", err);
      }
      const items = z.array(memoryRow).parse(
        hits.flatMap((h) =>
          h.id
            ? [
                {
                  id: h.id,
                  content:
                    h.content.length > 0 ? h.content : "(untitled memory)",
                  category: h.bucket,
                  createdAt: null,
                },
              ]
            : [],
        ),
      );
      return { configured: true, items, nextCursor: undefined, total: null };
    }

    // General has no tag of its own to filter on (it also holds untagged and
    // orphaned items), and HydraDB's filter is re-checked here either way. A
    // filtered page can come back sparse, so keep reading pages (a bounded
    // number) until it fills; the cursor is the next HydraDB page to read.
    const toRow = (item: HydraMemoryItem) => ({
      id: item.id,
      content: item.text.length > 0 ? item.text : "(untitled memory)",
      category: effectiveBucket(item.bucket, known),
      createdAt: item.timestamp ?? null,
    });
    const rows: Array<ReturnType<typeof toRow>> = [];
    let nextPage = page;
    let hasNext = true;
    let total: number | undefined;
    try {
      for (
        let read = 0;
        hasNext &&
        rows.length < input.limit &&
        read < (wanted ? BUCKET_SCAN_PAGES : 1);
        read++
      ) {
        const result = await hydraListMemories({
          collection,
          page: nextPage,
          pageSize: wanted ? HYDRA_MAX_LIST_PAGE_SIZE : input.limit,
          ...(wanted && wanted !== DEFAULT_MEMORY_BUCKET
            ? { bucket: wanted }
            : {}),
        });
        rows.push(
          ...result.items
            .map(toRow)
            .filter((row) => !wanted || row.category === wanted),
        );
        hasNext = result.hasNext;
        total = result.total;
        nextPage += 1;
      }
    } catch (err) {
      throw hydraFailure("list memories", err);
    }

    return {
      configured: true,
      items: z.array(memoryRow).parse(rows),
      nextCursor: hasNext ? String(nextPage) : undefined,
      // Only meaningful for the whole list; a filtered page can't know it.
      total: wanted ? null : (total ?? null),
    };
  });
