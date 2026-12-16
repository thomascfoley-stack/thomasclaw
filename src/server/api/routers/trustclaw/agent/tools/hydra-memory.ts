import { randomUUID } from "node:crypto";
import { db } from "~/server/clients/db";
import {
  HydraError,
  HYDRA_MAX_MEMORY_BATCH,
  hydraCollectionFor,
  hydraDeleteMemories,
  hydraIngestMemories,
  type HydraMemoryMetadata,
  hydraQuery,
  hydraSaveMemories,
  hydraSaveMemory,
  isHydraConfigured,
} from "~/server/clients/hydradb";
import {
  instanceOwner,
  MAX_MEMORY_CHARS,
  memoriesAfter,
  removeItems,
  saveMemoryItem,
  searchItems,
} from "~/server/memory";
import { ensureBucketsSeeded } from "../../bucket-service";
import { DEFAULT_MEMORY_BUCKET } from "../../memory-buckets";

export { MAX_MEMORY_CHARS };

// Saving, finding and forgetting a person's memories: in the app's own database
// (src/server/memory), or in HydraDB where the whole site uses it. There each
// memory is one item in the instance's collection, tagged with its bucket in
// additional_metadata, and this database keeps no copy.
//
// Writes and explicit searches THROW so callers can tell the user a save or
// lookup failed; per-turn recall swallows errors (a chat turn must still
// answer), and Settings surfaces the failures instead.

// Memories written before bucket tags existed (the earlier mirror copies and
// conversation summaries) carry no bucket, and a deleted bucket's memories
// keep its old slug. Both behave as General - the same outcome deleteBucket
// has always produced for memories.
export function effectiveBucket(
  tag: string | undefined,
  known: ReadonlySet<string>,
): string {
  return tag && known.has(tag) ? tag : DEFAULT_MEMORY_BUCKET;
}

async function knownBucketSlugs(instanceId: string): Promise<Set<string>> {
  await ensureBucketsSeeded(instanceId);
  const rows = await db.memoryBucket.findMany({
    where: { instanceId },
    select: { slug: true },
  });
  return new Set(rows.map((r) => r.slug));
}

export async function storeMemory(
  instanceId: string,
  content: string,
  bucket: string,
  options: {
    // A caller-chosen stable id (an upsert replaces the item in place);
    // default is a fresh one.
    id?: string;
    metadata?: Omit<HydraMemoryMetadata, "bucket">;
    // The chat it was said in.
    conversationId?: string;
  } = {},
): Promise<string> {
  if (!isHydraConfigured()) {
    const { id } = await saveMemoryItem(instanceOwner(instanceId), {
      id: options.id ?? `mem_${randomUUID()}`,
      text: content,
      // Work that started before its bucket was deleted still has the old name.
      bucket: effectiveBucket(bucket, await knownBucketSlugs(instanceId)),
      ...(options.metadata ? { metadata: textTags(options.metadata) } : {}),
      ...(options.conversationId
        ? { conversationId: options.conversationId }
        : {}),
    });
    return id;
  }
  const text = content.trim().slice(0, MAX_MEMORY_CHARS);
  if (!text) throw new Error("Nothing to remember - the memory was empty.");
  // No migration here: saving a new memory doesn't depend on the old ones,
  // and a migration problem must never block a save.
  return hydraSaveMemory({
    collection: hydraCollectionFor(instanceId),
    id: options.id ?? `mem_${randomUUID()}`,
    text,
    bucket,
    ...(options.metadata ? { metadata: options.metadata } : {}),
  });
}

// The tags that have a value. (Their type lets all of them be missing.)
function textTags(
  tags: Omit<HydraMemoryMetadata, "bucket">,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(tags).filter((tag): tag is [string, string] => !!tag[1]),
  );
}

// Answers false when there was no such memory. (HydraDB doesn't say.)
export async function removeMemory(
  instanceId: string,
  id: string,
): Promise<boolean> {
  // Its copy in this database too, or migrateLegacyMemories could bring it back.
  const removed = await removeItems(instanceOwner(instanceId), "memory", [id]);
  if (!isHydraConfigured()) return removed > 0;
  try {
    await hydraDeleteMemories({
      collection: hydraCollectionFor(instanceId),
      ids: [id],
    });
  } catch (err) {
    // Already gone is the outcome the caller wanted.
    if (!(err instanceof HydraError && err.status === 404)) throw err;
  }
  return true;
}

export interface RecalledMemory {
  id?: string;
  content: string;
  bucket: string;
  relevance?: number;
  metadata?: HydraMemoryMetadata;
  // When it was saved; the built-in store only.
  at?: Date;
}

// How many extra candidates to pull when filtering happens here rather than
// in HydraDB, so the filter doesn't starve the result.
const OVERSAMPLE = 3;
const MAX_CANDIDATES = 50;

export async function searchMemories(params: {
  instanceId: string;
  query: string;
  buckets: string[];
  limit: number;
  mode?: "fast" | "thinking";
  // Drop hits scoring below this fraction of the best one. Relative on
  // purpose: HydraDB's hybrid relevance isn't on the old cosine scale, so an
  // absolute cutoff would be a guess.
  relativeFloor?: number;
}): Promise<RecalledMemory[]> {
  const { instanceId, query, limit, mode, relativeFloor } = params;
  const buckets = [...new Set(params.buckets)];
  if (!isHydraConfigured()) {
    const hits = await searchItems(instanceOwner(instanceId), {
      query,
      buckets,
      limit,
    });
    return hits.map((hit) => ({
      id: hit.id,
      content: hit.text,
      bucket: hit.bucket ?? DEFAULT_MEMORY_BUCKET,
      relevance: hit.relevance,
      at: hit.at,
      metadata: hit.metadata,
    }));
  }
  const known = await knownBucketSlugs(instanceId);
  const collection = hydraCollectionFor(instanceId);

  const oversampled = Math.min(limit * OVERSAMPLE, MAX_CANDIDATES);
  const runQuery = (filter: string | undefined, maxResults: number) =>
    hydraQuery({
      query,
      type: "memory",
      collection,
      mode,
      maxResults,
      ...(filter ? { additionalMetadataFilter: { bucket: filter } } : {}),
    }).then((r) => r.hits);

  // Each wanted bucket is filtered exactly in HydraDB, so a busy bucket can't
  // crowd a quiet one out of a shared top-N. If HydraDB refuses the filter
  // (400), fall back to oversampling and filtering here.
  const exact = (bucket: string) =>
    runQuery(bucket, limit).catch((err: Error) => {
      if (!(err instanceof HydraError && err.status === 400)) throw err;
      return runQuery(undefined, oversampled).then((hits) =>
        hits.filter((h) => effectiveBucket(h.bucket, known) === bucket),
      );
    });

  const settled = await Promise.allSettled([
    ...buckets.map(exact),
    // General also owns untagged and orphaned items (see effectiveBucket),
    // which no exact filter matches - sweep for those separately.
    ...(buckets.includes(DEFAULT_MEMORY_BUCKET)
      ? [
          runQuery(undefined, oversampled).then((hits) =>
            hits.filter((h) => !h.bucket || !known.has(h.bucket)),
          ),
        ]
      : []),
  ]);

  // One bucket's query failing shouldn't cost the others: use what came back,
  // and only fail when every query did.
  const lists = settled.flatMap((r) =>
    r.status === "fulfilled" ? [r.value] : [],
  );
  // Rejection reasons are untyped; keep only real Errors.
  const failures: Error[] = settled.flatMap((r) =>
    r.status === "rejected"
      ? [
          r.reason instanceof Error
            ? r.reason
            : new Error("memory search failed"),
        ]
      : [],
  );
  if (lists.length === 0) {
    throw failures[0] ?? new Error("memory search failed");
  }
  if (failures.length > 0) {
    console.error(
      `[hydra-memory] ${failures.length} of ${settled.length} recall queries failed for ${instanceId}`,
    );
  }

  const hits = lists
    .flat()
    .sort((a, b) => (b.relevance ?? 0) - (a.relevance ?? 0));
  const best = hits[0]?.relevance;

  const wanted = new Set(buckets);
  const seen = new Set<string>();
  const out: RecalledMemory[] = [];
  for (const hit of hits) {
    if (
      relativeFloor !== undefined &&
      best !== undefined &&
      best > 0 &&
      hit.relevance !== undefined &&
      hit.relevance < best * relativeFloor
    ) {
      continue;
    }
    const bucket = effectiveBucket(hit.bucket, known);
    if (!wanted.has(bucket)) continue;
    const key = normalize(hit.content);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: hit.sourceId,
      content: hit.content,
      bucket,
      relevance: hit.relevance,
      ...(hit.metadata ? { metadata: hit.metadata } : {}),
    });
    if (out.length >= limit) break;
  }
  return out;
}

// Store conversation-summary text (compaction) so pruned context stays
// recallable. HydraDB extracts the durable facts (infer). Never throws.
export async function rememberInHydra(
  instanceId: string,
  texts: string[],
  options: { infer?: boolean } = {},
): Promise<number> {
  if (!isHydraConfigured()) return 0;
  try {
    const { saved } = await hydraIngestMemories({
      texts,
      collection: hydraCollectionFor(instanceId),
      infer: options.infer,
      additionalMetadata: { bucket: DEFAULT_MEMORY_BUCKET },
    });
    return saved;
  } catch (err) {
    console.error(
      `[hydra-memory] remember failed for instance ${instanceId}:`,
      err instanceof Error ? err.message : err,
    );
    return 0;
  }
}

// Copy of an instance's memories from this database (the built-in store,
// src/server/memory) into the site-wide HydraDB, so turning HydraDB on brings
// everybody's memories along. The stored ones are left in place. Turning it
// off and on again copies only what was saved since the last copy began.
//
// Resumable: progress is saved after every batch (hydraMemoryMigrationCursor),
// and each call stops starting batches after `budgetMs`, so a large history is
// copied across several calls without re-sending what's done or stalling a
// chat turn. Ids are kept, so any overlap is an idempotent upsert. (A cursor
// saved before the built-in store is an id without "mem_": it sorts first, and
// that copy starts over.)
// Items HydraDB didn't confirm stop the run so that batch is retried; items it
// explicitly rejected are logged and skipped (resending can't fix them).
const inFlight = new Map<string, Promise<void>>();

export function migrateLegacyMemories(
  instanceId: string,
  budgetMs = 20_000,
): Promise<void> {
  // One run per instance per process at a time.
  const running = inFlight.get(instanceId);
  if (running) return running;
  const run = copyLegacyMemories(instanceId, budgetMs).finally(() => {
    inFlight.delete(instanceId);
  });
  inFlight.set(instanceId, run);
  return run;
}

async function copyLegacyMemories(
  instanceId: string,
  budgetMs: number,
): Promise<void> {
  if (!isHydraConfigured()) return;
  const instance = await db.composioClawInstance.findUnique({
    where: { id: instanceId },
    select: { hydraMemoryMigratedAt: true, hydraMemoryMigrationCursor: true },
  });
  if (!instance) return;

  const lastCopy = instance.hydraMemoryMigratedAt;
  const collection = hydraCollectionFor(instanceId);
  const startedAt = new Date();
  const stopAt = startedAt.getTime() + budgetMs;
  let cursor = instance.hydraMemoryMigrationCursor ?? undefined;
  for (;;) {
    // Out of budget: the saved cursor picks up here next time.
    if (Date.now() > stopAt) return;

    const memories = await memoriesAfter(instanceOwner(instanceId), {
      limit: HYDRA_MAX_MEMORY_BATCH,
      ...(cursor ? { after: cursor } : {}),
      ...(lastCopy ? { changedSince: lastCopy } : {}),
    });
    if (memories.length === 0) {
      if (lastCopy && !cursor) return;
      break;
    }

    const { errors, unacknowledged } = await hydraSaveMemories({
      collection,
      items: memories.map((memory) => ({
        id: memory.id,
        text: memory.text,
        bucket: memory.bucket ?? DEFAULT_MEMORY_BUCKET,
        metadata: memory.metadata,
      })),
    });
    if (unacknowledged > 0) {
      throw new HydraError(
        `Memory migration: ${unacknowledged} item(s) not confirmed by HydraDB`,
      );
    }
    if (errors.length > 0) {
      console.error(
        `[hydra-memory] migration skipped ${errors.length} row(s) HydraDB rejected for ${instanceId}: ${errors[0]}`,
      );
    }

    cursor = memories[memories.length - 1]!.id;
    await db.composioClawInstance.update({
      where: { id: instanceId },
      data: { hydraMemoryMigrationCursor: cursor },
    });
    if (memories.length < HYDRA_MAX_MEMORY_BATCH) break;
  }

  await db.composioClawInstance.update({
    where: { id: instanceId },
    data: {
      hydraMemoryMigratedAt: startedAt,
      hydraMemoryMigrationCursor: null,
    },
  });
}

function normalize(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}
