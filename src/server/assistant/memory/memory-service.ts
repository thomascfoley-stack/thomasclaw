import "server-only";
import { TRPCError } from "@trpc/server";
import { db } from "~/server/clients/db";
import {
  HydraError,
  hydraCollectionFor,
  hydraRelations,
  isHydraConfigured,
} from "~/server/clients/hydradb";
import {
  type RecalledMemory,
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
  type ForgetVerification,
  type RecallMemoriesInput,
  type RecallMemoriesOutput,
  type SaveMemoryInput,
  type WriteVerification,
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

function sameText(a: string, b: string): boolean {
  const norm = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");
  return norm(a) === norm(b);
}

// A fresh recall across every bucket, exactly as the page would run it.
async function recallHits(
  instanceId: string,
  query: string,
): Promise<RecalledMemory[]> {
  const buckets = await db.memoryBucket.findMany({
    where: { instanceId },
    select: { slug: true },
  });
  return searchMemories({
    instanceId,
    query,
    buckets: buckets.map((bucket) => bucket.slug),
    limit: 10,
  });
}

// After a save or correction: is the new text recalled under this id, and
// does any copy of the previous text still come back (the item itself or a
// chunk derived from it)?
async function verifyWrite(
  instanceId: string,
  id: string,
  text: string,
  previousText: string | undefined,
): Promise<WriteVerification> {
  try {
    const current = await recallHits(instanceId, text);
    const present = current.some(
      (hit) => hit.id === id && sameText(hit.content, text),
    );
    const staleHits =
      previousText && !sameText(previousText, text)
        ? (await recallHits(instanceId, previousText)).filter((hit) =>
            sameText(hit.content, previousText),
          ).length
        : 0;
    if (staleHits > 0) {
      return {
        status: "stale",
        present,
        staleHits,
        notice: `${staleHits} recall hit${staleHits === 1 ? "" : "s"} still carr${staleHits === 1 ? "ies" : "y"} the previous text.`,
      };
    }
    if (!present) {
      return {
        status: "unverified",
        present,
        staleHits,
        notice:
          "HydraDB accepted the write but a recall does not return it yet (it may still be indexing). Recall again in a moment.",
      };
    }
    return { status: "verified", present, staleHits, notice: null };
  } catch {
    return {
      status: "unverified",
      present: false,
      staleHits: 0,
      notice: "HydraDB accepted the write but the follow-up recall failed.",
    };
  }
}

// After a forget: does a recall for the text still return the id or its
// text (derived chunks share the id), and does the graph still attribute
// relations to the id?
async function verifyForgotten(
  instanceId: string,
  id: string,
  text: string | undefined,
): Promise<ForgetVerification> {
  try {
    const residualHits = text
      ? (await recallHits(instanceId, text)).filter(
          (hit) => hit.id === id || sameText(hit.content, text),
        ).length
      : 0;
    let residualRelations = 0;
    try {
      const { relations } = await hydraRelations({
        sourceId: id,
        type: "memory",
        collection: hydraCollectionFor(instanceId),
        limit: 50,
      });
      residualRelations = relations.length;
    } catch (err) {
      // No source any more is the outcome we want.
      if (!(err instanceof HydraError && err.status === 404)) throw err;
    }
    if (residualHits > 0 || residualRelations > 0) {
      return {
        status: "residual",
        residualHits,
        residualRelations,
        notice: `After the delete, ${residualHits} recall hit${residualHits === 1 ? "" : "s"} and ${residualRelations} graph relation${residualRelations === 1 ? "" : "s"} still came back for this memory.`,
      };
    }
    return {
      status: "gone",
      residualHits: 0,
      residualRelations: 0,
      notice: text
        ? null
        : "Checked the graph only; recall was not re-run because no text was supplied.",
    };
  } catch {
    return {
      status: "unchecked",
      residualHits: 0,
      residualRelations: 0,
      notice:
        "The delete succeeded but the follow-up recall could not be run. Recall again to confirm.",
    };
  }
}

export async function saveAssistantMemory(
  userId: string,
  input: SaveMemoryInput,
): Promise<{ item: AssistantMemoryItem; verification: WriteVerification }> {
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
    verification: await verifyWrite(instanceId, id, input.text, undefined),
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
): Promise<{ item: AssistantMemoryItem; verification: WriteVerification }> {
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
    verification: await verifyWrite(
      instanceId,
      id,
      input.text,
      input.previousText,
    ),
  };
}

export async function forgetAssistantMemory(
  userId: string,
  input: ForgetMemoryInput,
): Promise<{ id: string; forgotten: true; verification: ForgetVerification }> {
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
  return {
    id: input.id,
    forgotten: true,
    verification: await verifyForgotten(instanceId, input.id, input.text),
  };
}
