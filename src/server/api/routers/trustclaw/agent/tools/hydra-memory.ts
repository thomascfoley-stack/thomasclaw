import { randomUUID } from "node:crypto";
import { db } from "~/server/clients/db";
import {
  HydraError,
  HYDRA_MAX_MEMORY_BATCH,
  hydraCollectionFor,
  hydraDeleteMemories,
  hydraIngestMemories,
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

export function requireMemoryLayer(): void {
  if (!isHydraConfigured()) {
    throw new Error(
      "Memory needs HydraDB - set HYDRADB_API_KEY and HYDRADB_DATABASE.",
    );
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
): Promise<string> {
  requireMemoryLayer();
  const text = content.trim().slice(0, MAX_MEMORY_CHARS);
  if (!text) throw new Error("Nothing to remember - the memory was empty.");
  await migrateLegacyMemories(instanceId);
  return hydraSaveMemory({
    collection: hydraCollectionFor(instanceId),
    id: `mem_${randomUUID()}`,
    text,
    bucket,
  });
}

export async function removeMemory(instanceId: string, id: string): Promise<void> {
  requireMemoryLayer();
  try {
    await hydraDeleteMemories({ collection: hydraCollectionFor(instanceId), ids: [id] });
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
}

// How many extra candidates to pull when bucket filtering happens here rather
// than in HydraDB, so filtering doesn't starve the result.
const OVERSAMPLE = 3;
const MAX_CANDIDATES = 50;

export async function searchMemories(params: {
  instanceId: string;
  query: string;
  buckets: string[];
  limit: number;
  mode?: "fast" | "thinking";
}): Promise<RecalledMemory[]> {
  requireMemoryLayer();
  const { instanceId, query, limit, mode } = params;
  const buckets = [...new Set(params.buckets)];
  const known = await knownBucketSlugs(instanceId);
  const collection = hydraCollectionFor(instanceId);

  const onlyBucket = buckets.length === 1 ? buckets[0] : undefined;
  // One tagged bucket: let HydraDB filter exactly. General also has to catch
  // untagged/orphaned items (see effectiveBucket), which no exact filter can
  // express - so General, or a mix, is filtered here after oversampling.
  const serverFilter =
    onlyBucket && onlyBucket !== DEFAULT_MEMORY_BUCKET ? onlyBucket : undefined;

  const run = (filter: string | undefined) =>
    hydraQuery({
      query,
      type: "memory",
      collection,
      mode,
      maxResults: filter ? limit : Math.min(limit * OVERSAMPLE, MAX_CANDIDATES),
      ...(filter ? { additionalMetadataFilter: { bucket: filter } } : {}),
    });

  let hits;
  try {
    ({ hits } = await run(serverFilter));
  } catch (err) {
    // A 400 means the filter itself was refused - fall back to filtering here.
    if (!(serverFilter && err instanceof HydraError && err.status === 400)) throw err;
    ({ hits } = await run(undefined));
  }

  const wanted = new Set(buckets);
  const seen = new Set<string>();
  const out: RecalledMemory[] = [];
  for (const hit of hits) {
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
// in Neon) into HydraDB, so switching stores loses nothing. Stable ids
// (mem_<row id>) make it idempotent: a crash or a concurrent run just upserts
// the same items again. The Neon rows are left in place, untouched.
export async function migrateLegacyMemories(instanceId: string): Promise<void> {
  if (!isHydraConfigured()) return;
  const instance = await db.composioClawInstance.findUnique({
    where: { id: instanceId },
    select: { hydraMemoryMigratedAt: true },
  });
  if (!instance || instance.hydraMemoryMigratedAt) return;

  const collection = hydraCollectionFor(instanceId);
  let cursor: string | undefined;
  for (;;) {
    const rows = await db.memory.findMany({
      where: { instanceId },
      select: { id: true, content: true, category: true },
      orderBy: { id: "asc" },
      take: HYDRA_MAX_MEMORY_BATCH,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (rows.length === 0) break;

    const { errors } = await hydraSaveMemories({
      collection,
      items: rows
        .filter((r) => r.content.trim().length > 0)
        .map((r) => ({
          id: `mem_${r.id}`,
          text: r.content.slice(0, MAX_MEMORY_CHARS),
          bucket: r.category,
        })),
    });
    // Leave the flag unset so the next call retries the whole (idempotent) copy.
    if (errors.length > 0) {
      throw new HydraError(`Memory migration: ${errors[0]}`);
    }
    cursor = rows[rows.length - 1]!.id;
    if (rows.length < HYDRA_MAX_MEMORY_BATCH) break;
  }

  await db.composioClawInstance.update({
    where: { id: instanceId },
    data: { hydraMemoryMigratedAt: new Date() },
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
