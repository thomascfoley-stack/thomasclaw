import "server-only";
import { TRPCError } from "@trpc/server";
import { db } from "~/server/clients/db";
import { HydraError, isHydraConfigured } from "~/server/clients/hydradb";
import {
  removeMemory,
  searchMemories,
  storeMemory,
} from "~/server/api/routers/trustclaw/agent/tools/hydra-memory";
import { ensureBucketsSeeded } from "~/server/api/routers/trustclaw/bucket-service";
import { DEFAULT_MEMORY_BUCKET } from "~/server/api/routers/trustclaw/memory-buckets";
import {
  type AssistantMemoryItem,
  type CorrectMemoryInput,
  type ForgetMemoryInput,
  type RecallMemoriesInput,
  type RecallMemoriesOutput,
  type SaveMemoryInput,
} from "./memory.schema";
import { provenanceTags, readProvenance } from "./provenance";

// HydraDB is the only store (one collection per instance); nothing here is
// cached or derived, so every recall reflects the last save, correction or
// forget. Ids are used exactly as the caller supplied them, scoped by the
// caller's own collection.

const LEGACY_PREFIX = "mem_";

async function instanceIdFor(userId: string): Promise<string> {
  if (!isHydraConfigured()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Memory is off: HydraDB is not configured (HYDRADB_API_KEY, HYDRADB_DATABASE).",
    });
  }
  const instance = await db.composioClawInstance.findUnique({
    where: { userId },
    select: { id: true },
  });
  if (!instance) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "No agent instance found for this user.",
    });
  }
  return instance.id;
}

function gateway(verb: string, err: unknown): never {
  if (err instanceof HydraError && err.status === 409) {
    throw new TRPCError({
      code: "CONFLICT",
      message: `That memory is still being indexed, so it could not be ${verb} yet. Try again in a moment.`,
    });
  }
  if (err instanceof HydraError && err.status === 404) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "That memory no longer exists.",
    });
  }
  throw new TRPCError({
    code: "BAD_GATEWAY",
    message: `HydraDB couldn't complete that: the memory was not ${verb}.`,
  });
}

export async function saveAssistantMemory(
  userId: string,
  input: SaveMemoryInput,
): Promise<{ item: AssistantMemoryItem }> {
  const instanceId = await instanceIdFor(userId);
  await ensureBucketsSeeded(instanceId);
  const at = new Date();
  const metadata = provenanceTags({ userId, at });
  let id: string;
  try {
    id = await storeMemory(instanceId, input.text, DEFAULT_MEMORY_BUCKET, {
      metadata,
    });
  } catch (err) {
    gateway("saved", err);
  }
  return {
    item: {
      id,
      text: input.text,
      bucket: DEFAULT_MEMORY_BUCKET,
      relevance: null,
      provenance: readProvenance(metadata, userId),
      tainted: true,
    },
  };
}

export async function recallAssistantMemories(
  userId: string,
  input: RecallMemoriesInput,
): Promise<RecallMemoriesOutput> {
  const instanceId = await instanceIdFor(userId);
  await ensureBucketsSeeded(instanceId);
  const buckets = await db.memoryBucket.findMany({
    where: { instanceId },
    select: { slug: true },
  });
  let hits;
  try {
    hits = await searchMemories({
      instanceId,
      query: input.query,
      buckets: buckets.map((bucket) => bucket.slug),
      limit: input.limit,
    });
  } catch (err) {
    gateway("recalled", err);
  }
  const items: AssistantMemoryItem[] = [];
  let unbound = 0;
  for (const hit of hits) {
    if (!hit.id) {
      unbound += 1;
      continue;
    }
    items.push({
      id: hit.id,
      text: hit.content,
      bucket: hit.bucket,
      relevance: hit.relevance ?? null,
      provenance: readProvenance(hit.metadata, userId),
      tainted: true,
    });
  }
  return {
    query: input.query,
    recalledAt: new Date().toISOString(),
    items,
    unbound,
  };
}

// Replace the item in place (same id, upsert) with the user's text and a
// fresh authorization. The old text is gone from the item; no copy is kept.
export async function correctAssistantMemory(
  userId: string,
  input: CorrectMemoryInput,
): Promise<{ item: AssistantMemoryItem }> {
  const instanceId = await instanceIdFor(userId);
  const at = new Date();
  const metadata = provenanceTags({ userId, at, correctedAt: at });
  let id: string;
  try {
    id = await storeMemory(instanceId, input.text, DEFAULT_MEMORY_BUCKET, {
      id: input.id,
      metadata,
    });
  } catch (err) {
    gateway("corrected", err);
  }
  if (id !== input.id) {
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message:
        "HydraDB stored the correction under a different id. Recall again to see what it holds.",
    });
  }
  return {
    item: {
      id,
      text: input.text,
      bucket: DEFAULT_MEMORY_BUCKET,
      relevance: null,
      provenance: readProvenance(metadata, userId),
      tainted: true,
    },
  };
}

export async function forgetAssistantMemory(
  userId: string,
  input: ForgetMemoryInput,
): Promise<{ id: string; forgotten: true }> {
  const instanceId = await instanceIdFor(userId);
  try {
    // Strict delete: a 409 (still indexing) is an error, not a silent no-op.
    await removeMemory(instanceId, input.id);
  } catch (err) {
    gateway("forgotten", err);
  }
  // A legacy copy keeps its Neon row id; drop that row too so no stale copy
  // of a forgotten memory remains anywhere.
  if (input.id.startsWith(LEGACY_PREFIX)) {
    await db.memory.deleteMany({
      where: { id: input.id.slice(LEGACY_PREFIX.length), instanceId },
    });
  }
  return { id: input.id, forgotten: true };
}
