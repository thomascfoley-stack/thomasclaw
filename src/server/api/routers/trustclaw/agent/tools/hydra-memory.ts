import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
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
import { ensureBucketsSeeded } from "../../bucket-service";
import { DEFAULT_MEMORY_BUCKET } from "../../memory-buckets";

// HydraDB is the memory layer - the only place memories live. Each memory is
// one HydraDB memory item in the instance's collection, tagged with its bucket
// in additional_metadata. Neon keeps no copy.
//
// Writes and explicit searches THROW so callers can tell the user a save or
// lookup failed; per-turn recall swallows errors (a chat turn must still
// answer), and Settings surfaces HydraDB failures instead.

export const MAX_MEMORY_CHARS = 8000;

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

// Shown to people as it is: nobody using the site can set this up.
export const MEMORY_OFF_MESSAGE = "Memory isn't set up on this server yet.";

export function requireMemoryLayer(): void {
  if (!isHydraConfigured()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: MEMORY_OFF_MESSAGE,
    });
  }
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
  } = {},
): Promise<string> {
  requireMemoryLayer();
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

export async function removeMemory(
  instanceId: string,
  id: string,
): Promise<void> {
  requireMemoryLayer();
  try {
    await hydraDeleteMemories({
      collection: hydraCollectionFor(instanceId),
      ids: [id],
    });
  } catch (err) {
    // Already gone is the outcome the caller wanted.
    if (err instanceof HydraError && err.status === 404) return;
    throw err;
  }
}

export interface RecalledMemory {
  id?: string;
  content: string;
  bucket: string;
  relevance?: number;
  metadata?: HydraMemoryMetadata;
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
  requireMemoryLayer();
  const { instanceId, query, limit, mode, relativeFloor } = params;
  const buckets = [...new Set(params.buckets)];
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

// One-time copy of an instance's pre-HydraDB memories (the old pgvector rows
// in Neon) into HydraDB, so switching stores loses nothing. The Neon rows are
// left in place, untouched.
//
// Resumable: progress is saved after every batch (hydraMemoryMigrationCursor),
// and each call stops starting batches after `budgetMs`, so a large history is
// copied across several calls without re-sending what's done or stalling a
// chat turn. Stable ids (mem_<row id>) make any overlap an idempotent upsert.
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
  if (!instance || instance.hydraMemoryMigratedAt) return;

  const collection = hydraCollectionFor(instanceId);
  const stopAt = Date.now() + budgetMs;
  let cursor = instance.hydraMemoryMigrationCursor ?? undefined;
  for (;;) {
    // Out of budget: the saved cursor picks up here next time.
    if (Date.now() > stopAt) return;

    const rows = await db.memory.findMany({
      where: { instanceId },
      select: { id: true, content: true, category: true },
      orderBy: { id: "asc" },
      take: HYDRA_MAX_MEMORY_BATCH,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (rows.length === 0) break;

    const { errors, unacknowledged } = await hydraSaveMemories({
      collection,
      items: rows
        .filter((r) => r.content.trim().length > 0)
        .map((r) => ({
          id: `mem_${r.id}`,
          text: r.content.slice(0, MAX_MEMORY_CHARS),
          bucket: r.category,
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

    cursor = rows[rows.length - 1]!.id;
    await db.composioClawInstance.update({
      where: { id: instanceId },
      data: { hydraMemoryMigrationCursor: cursor },
    });
    if (rows.length < HYDRA_MAX_MEMORY_BATCH) break;
  }

  await db.composioClawInstance.update({
    where: { id: instanceId },
    data: {
      hydraMemoryMigratedAt: new Date(),
      hydraMemoryMigrationCursor: null,
    },
  });
}

function normalize(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

// Merge recall lists into one bounded, de-duplicated list. The primary list
// wins ties; near-duplicates (same text modulo case/whitespace) are dropped.
export function mergeRecall(
  primary: string[],
  secondary: string[],
  max: number,
): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const text of [...primary, ...secondary]) {
    const key = normalize(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(text);
    if (merged.length >= max) break;
  }
  return merged;
}
