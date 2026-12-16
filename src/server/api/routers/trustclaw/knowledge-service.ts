import { createHash, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import {
  HydraError,
  hydraCollectionFor,
  hydraDeleteKnowledge,
  hydraIngestTextDocument,
  hydraIngestKnowledgeFile,
  hydraKnowledgeStatus,
  isHydraConfigured,
  type HydraKnowledgeWriteResult,
} from "~/server/clients/hydradb";
import { fetchPublicPage, WebFetchError } from "~/server/clients/web-fetch";
import {
  extractFileText,
  type FileText,
  UnreadableFileError,
} from "~/server/knowledge/extract-text";
import {
  instanceOwner,
  MAX_DOCUMENT_CHARS,
  MemoryOwnerGoneError,
  removeItems,
  saveDocuments,
  storedIds,
  titleFrom,
  withOwnerTransaction,
} from "~/server/memory";
import { ensureBucketsSeeded } from "./bucket-service";
import {
  hasAllowedExtension,
  KNOWLEDGE_MAX_UPLOAD_BYTES,
  KNOWLEDGE_UPLOAD_EXTENSIONS,
} from "./knowledge-limits";
import { DEFAULT_MEMORY_BUCKET } from "./memory-buckets";

// A KnowledgeSource row records where something came from, which bucket it
// belongs to, its state and its sync schedule. Its text is in the built-in
// memory, as a document with the row's hydraId as its id, saved together with
// the row (saveInMemory). Where the site has its own HydraDB
// (isHydraConfigured), the content goes there instead: it parses and indexes
// it on its own time, and only the row is ours.

// A single app item is indexed as one document - keep it bounded.
const MAX_APP_CONTENT_CHARS = 300_000;
const MAX_MIME_TYPE_CHARS = 100;

// Daily cron fires anywhere in a 60-minute window on Hobby; a source synced
// "yesterday" must still count as due today.
const RESYNC_AFTER_MS = 20 * 60 * 60 * 1000;
const MAX_STATUS_REFRESH = 10;
// A source HydraDB still has no record of after this long never landed (the
// function died mid-ingest) - stop showing it as indexing.
const NEVER_LANDED_AFTER_MS = 15 * 60 * 1000;
// Daily link re-sync: bounded work per sweeper run. The sweeper's function
// has 300s; stop *starting* syncs well before that (each can take ~60s).
const SYNC_BATCH = 200;
const SYNC_CONCURRENCY = 4;
const SYNC_BUDGET_MS = 200_000;

const REMOVED_MEANWHILE = "That source was removed while it was being added.";

export const knowledgeSourceSelect = {
  id: true,
  bucketSlug: true,
  kind: true,
  title: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  url: true,
  appType: true,
  status: true,
  error: true,
  syncDaily: true,
  lastSyncedAt: true,
  createdAt: true,
} as const;

export async function instanceIdForUser(userId: string): Promise<string> {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId },
    select: { id: true },
  });
  if (!instance) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
  }
  return instance.id;
}

export async function resolveKnowledgeBucket(
  instanceId: string,
  slug: string | undefined,
): Promise<string> {
  if (!slug) return DEFAULT_MEMORY_BUCKET;
  await ensureBucketsSeeded(instanceId);
  const bucket = await db.memoryBucket.findUnique({
    where: { instanceId_slug: { instanceId, slug } },
    select: { slug: true },
  });
  if (bucket) return bucket.slug;

  const existing = await db.memoryBucket.findMany({
    where: { instanceId },
    select: { slug: true },
  });
  throw new TRPCError({
    code: "BAD_REQUEST",
    message: `No bucket "${slug}". Available: ${existing.map((b) => b.slug).join(", ")}.`,
  });
}

function stableHash(...parts: string[]): string {
  return createHash("sha256")
    .update(parts.join("\u0000"))
    .digest("hex")
    .slice(0, 32);
}

// Re-adding the same page (fragment aside) updates the existing source.
export function normalizeSourceUrl(raw: string): string {
  const url = new URL(raw.trim());
  url.hash = "";
  return url.toString();
}

export function urlHydraId(instanceId: string, normalizedUrl: string): string {
  return `ksurl_${stableHash(instanceId, normalizedUrl)}`;
}

// The same app item (e.g. one Notion page) always maps to the same source, so
// a scheduled re-ingest replaces it rather than piling up copies.
export function appHydraId(instanceId: string, sourceKey: string): string {
  return `ksapp_${stableHash(instanceId, sourceKey.trim())}`;
}

function hydraFailure(action: string, err: unknown): TRPCError {
  const detail = err instanceof Error ? err.message : "unknown error";
  return new TRPCError({
    code: "BAD_GATEWAY",
    message: `Couldn't ${action}: ${detail}`,
  });
}

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

function writeFields(result: HydraKnowledgeWriteResult, now: Date) {
  return {
    status: result.status,
    error: result.error ?? null,
    lastSyncedAt: now,
  };
}

// Every write records its Neon row BEFORE calling HydraDB. If the function is
// killed mid-ingest, what's left is a visible "indexing" row the user can
// remove (it turns "failed" once it's clearly never landing) - never content
// in HydraDB that Neon has lost track of. A failed ingest removes a row this
// call created.
async function createPendingRow(
  data: Prisma.KnowledgeSourceUncheckedCreateInput,
): Promise<string | null> {
  try {
    const row = await db.knowledgeSource.create({
      data: { ...data, status: "queued" },
      select: { id: true },
    });
    return row.id;
  } catch (err) {
    // A concurrent call created the same source first - write into that one.
    if (isUniqueViolation(err)) return null;
    throw err;
  }
}

async function dropPendingRow(id: string | null): Promise<void> {
  if (!id) return;
  await db.knowledgeSource.delete({ where: { id } }).catch(() => undefined);
}

// A 4xx (other than timeout / conflict / rate limit) is HydraDB refusing the
// item outright. A timeout, 5xx or network error might have stored it anyway.
function isDefiniteRejection(err: unknown): boolean {
  return (
    err instanceof HydraError &&
    err.status !== undefined &&
    err.status >= 400 &&
    err.status < 500 &&
    ![408, 409, 429].includes(err.status)
  );
}

// After a failed write: a row this call created is dropped only when HydraDB
// definitely refused the item. If it might have landed, the row stays as a
// removable "failed" entry - removing it also removes it from HydraDB - so
// the content can't end up somewhere Neon lost track of. Pre-existing rows
// are left untouched (their previous version is still indexed).
async function settleFailedWrite(
  pendingId: string | null,
  err: unknown,
): Promise<void> {
  if (!pendingId) return;
  if (isDefiniteRejection(err)) {
    await dropPendingRow(pendingId);
    return;
  }
  await db.knowledgeSource
    .update({
      where: { id: pendingId },
      data: {
        status: "failed",
        error: "This may not have been saved. Remove it and add it again.",
      },
    })
    .catch(() => undefined);
}

function isRowGone(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025"
  );
}

// Record the write's outcome. If the user removed the source while it was
// uploading, the row is gone - take the content back out of HydraDB rather
// than leave it searchable with nothing in Neon pointing at it.
async function finishWrite(
  instanceId: string,
  hydraId: string,
  data: Prisma.KnowledgeSourceUpdateInput,
) {
  try {
    return await db.knowledgeSource.update({
      where: { instanceId_hydraId: { instanceId, hydraId } },
      data,
      select: knowledgeSourceSelect,
    });
  } catch (err) {
    if (!isRowGone(err)) throw err;
    await hydraDeleteKnowledge({
      collection: hydraCollectionFor(instanceId),
      ids: [hydraId],
    }).catch((deleteErr: Error) => {
      console.error(
        `[knowledge] couldn't remove ${hydraId} after its row was deleted:`,
        deleteErr.message,
      );
    });
    throw new TRPCError({
      code: "CONFLICT",
      message: REMOVED_MEANWHILE,
    });
  }
}

async function textOf(file: Blob, name: string): Promise<FileText> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return await extractFileText({ name, type: file.type, bytes });
  } catch (err) {
    if (!(err instanceof UnreadableFileError)) throw err;
    throw new TRPCError({ code: "BAD_REQUEST", message: err.message });
  }
}

// Saves a source and its text in the built-in memory, in one transaction: it
// is ready at once, or nothing of it was kept. Saving it again updates it, and
// text that is still the same is not written again.
async function saveInMemory(source: {
  instanceId: string;
  id: string;
  type: string;
  title: string;
  text: string;
  // There was more than `text`.
  clipped?: boolean;
  url?: string;
  // The bucket that was asked for. A source keeps the one it has otherwise.
  bucketSlug?: string;
  // Nothing is saved if the source is no longer in the list.
  refresh?: boolean;
  row: Pick<
    Prisma.KnowledgeSourceUncheckedCreateInput,
    | "kind"
    | "fileName"
    | "mimeType"
    | "sizeBytes"
    | "url"
    | "appType"
    | "syncDaily"
  >;
}) {
  const { instanceId, id, title } = source;
  const owner = instanceOwner(instanceId);
  const save = async (tx: Prisma.TransactionClient) => {
    const [saved] = await saveDocuments(
      owner,
      [{ id, title, type: source.type, text: source.text, url: source.url }],
      tx,
    );
    if (!saved?.saved) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: saved?.error ?? "That couldn't be saved. Try again.",
      });
    }
    // Reading a page is slow: look again. The memory is locked from here on,
    // so the source can't be removed before its row is written.
    const where = { instanceId_hydraId: { instanceId, hydraId: id } };
    const existing = await tx.knowledgeSource.findUnique({
      where,
      select: { bucketSlug: true },
    });
    if (source.refresh && !existing) {
      throw new TRPCError({ code: "CONFLICT", message: REMOVED_MEANWHILE });
    }
    const slug = source.bucketSlug ?? existing?.bucketSlug;
    const bucket = slug
      ? await tx.memoryBucket.findUnique({
          where: { instanceId_slug: { instanceId, slug } },
          select: { slug: true },
        })
      : null;
    const kept = Math.min(source.text.length, MAX_DOCUMENT_CHARS);
    const data = {
      ...source.row,
      bucketSlug: bucket?.slug ?? DEFAULT_MEMORY_BUCKET,
      title,
      status: "completed",
      // On a source that is ready, a note (knowledge-source-row.tsx).
      error:
        source.clipped || saved.clipped
          ? `Too long to keep whole: only the first ${kept.toLocaleString("en-US")} characters were saved.`
          : null,
      lastSyncedAt: new Date(),
    };
    return tx.knowledgeSource.upsert({
      where,
      create: { ...data, instanceId, hydraId: id },
      update: data,
      select: knowledgeSourceSelect,
    });
  };
  try {
    return await withOwnerTransaction(owner, save);
  } catch (err) {
    if (!(err instanceof MemoryOwnerGoneError)) throw err;
    throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
  }
}

export async function ingestUploadedFile(params: {
  instanceId: string;
  bucketSlug?: string;
  file: File;
}) {
  const { instanceId, file } = params;

  if (file.size === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "That file is empty.",
    });
  }
  if (file.size > KNOWLEDGE_MAX_UPLOAD_BYTES) {
    throw new TRPCError({
      code: "PAYLOAD_TOO_LARGE",
      message: "Files must be 4 MB or smaller.",
    });
  }
  if (!hasAllowedExtension(file.name)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Unsupported file type. Use ${KNOWLEDGE_UPLOAD_EXTENSIONS.join(", ")}.`,
    });
  }

  const bucketSlug = await resolveKnowledgeBucket(
    instanceId,
    params.bucketSlug,
  );
  const hydraId = `ks_${randomUUID()}`;
  // Whoever sends the file names it: only the text counts towards a limit.
  const title = titleFrom(file.name);
  const row = {
    kind: "file",
    fileName: title,
    mimeType: file.type.slice(0, MAX_MIME_TYPE_CHARS) || null,
    sizeBytes: file.size,
  };
  if (!isHydraConfigured()) {
    return saveInMemory({
      instanceId,
      id: hydraId,
      type: "file",
      title,
      ...(await textOf(file, file.name)),
      bucketSlug,
      row,
    });
  }

  const pendingId = await createPendingRow({
    instanceId,
    bucketSlug,
    title,
    hydraId,
    ...row,
  });

  let result: HydraKnowledgeWriteResult;
  try {
    result = await hydraIngestKnowledgeFile({
      id: hydraId,
      collection: hydraCollectionFor(instanceId),
      file,
      fileName: file.name,
    });
  } catch (err) {
    await settleFailedWrite(pendingId, err);
    throw hydraFailure("store that file", err);
  }

  return finishWrite(instanceId, hydraId, writeFields(result, new Date()));
}

// Re-adding a source keeps its bucket unless the caller explicitly chose one
// (a scheduled agent re-ingest shouldn't quietly move it to General).
async function bucketForWrite(
  instanceId: string,
  requested: string | undefined,
  existing: string | undefined,
): Promise<string> {
  if (requested !== undefined) {
    return resolveKnowledgeBucket(instanceId, requested);
  }
  return existing ?? DEFAULT_MEMORY_BUCKET;
}

export async function ingestUrl(params: {
  instanceId: string;
  bucketSlug?: string;
  url: string;
  syncDaily: boolean;
  // Reads a link of the list again. What the person changes there in the
  // meantime stays, also that they removed it.
  refresh?: boolean;
}) {
  const { instanceId } = params;

  let normalized: string;
  try {
    normalized = normalizeSourceUrl(params.url);
  } catch {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "That doesn't look like a valid link.",
    });
  }

  const hydraId = urlHydraId(instanceId, normalized);
  const existing = await db.knowledgeSource.findUnique({
    where: { instanceId_hydraId: { instanceId, hydraId } },
    select: { bucketSlug: true, syncDaily: true },
  });
  const bucketSlug = await bucketForWrite(
    instanceId,
    params.bucketSlug,
    existing?.bucketSlug,
  );
  // Re-adding can turn daily sync on, never off - that's the row's switch.
  const syncDaily = params.syncDaily || (existing?.syncDaily ?? false);
  const now = new Date();

  let page;
  try {
    page = await fetchPublicPage(normalized);
  } catch (err) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        err instanceof WebFetchError
          ? err.message
          : "Couldn't fetch that link.",
    });
  }

  if (page.kind === "text" && page.text.trim().length === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "That page has no readable text (it may need JavaScript to render).",
    });
  }

  const title = titleFrom(page.title);
  const mimeType = page.kind === "file" ? page.mimeType : "text/html";
  if (!isHydraConfigured()) {
    return saveInMemory({
      instanceId,
      id: hydraId,
      type: page.kind === "file" ? "file" : "webpage",
      title,
      ...(page.kind === "file"
        ? await textOf(page.file, page.fileName)
        : { text: page.text, clipped: page.clipped }),
      url: page.finalUrl,
      bucketSlug: params.bucketSlug && bucketSlug,
      refresh: params.refresh,
      row: {
        kind: "url",
        url: normalized,
        mimeType,
        ...(params.refresh ? {} : { syncDaily }),
      },
    });
  }

  const pendingId = existing
    ? null
    : await createPendingRow({
        instanceId,
        bucketSlug,
        kind: "url",
        title,
        hydraId,
        url: normalized,
        mimeType,
        syncDaily,
      });

  let result: HydraKnowledgeWriteResult;
  try {
    const collection = hydraCollectionFor(instanceId);
    result =
      page.kind === "file"
        ? await hydraIngestKnowledgeFile({
            id: hydraId,
            collection,
            file: page.file,
            fileName: page.fileName,
          })
        : await hydraIngestTextDocument({
            collection,
            source: {
              id: hydraId,
              title,
              type: "webpage",
              text: page.text,
              url: page.finalUrl,
              timestamp: now.toISOString(),
              additionalMetadata: { bucket: bucketSlug },
            },
          });
  } catch (err) {
    await settleFailedWrite(pendingId, err);
    throw hydraFailure("store that page", err);
  }

  return finishWrite(instanceId, hydraId, {
    bucketSlug,
    title,
    mimeType,
    syncDaily,
    ...writeFields(result, now),
  });
}

// Content the agent already pulled from a connected app (via its Composio
// tools) and wants indexed. `sourceKey` should identify the item in its app
// (a page id or URL) so a later re-ingest replaces it.
export async function ingestAppContent(params: {
  instanceId: string;
  bucketSlug?: string;
  title: string;
  content: string;
  sourceKey: string;
  appType: string;
  sourceUrl?: string;
}) {
  const { instanceId } = params;

  const hydraId = appHydraId(instanceId, params.sourceKey);
  const existing = await db.knowledgeSource.findUnique({
    where: { instanceId_hydraId: { instanceId, hydraId } },
    select: { bucketSlug: true },
  });
  const bucketSlug = await bucketForWrite(
    instanceId,
    params.bucketSlug,
    existing?.bucketSlug,
  );
  const appType = params.appType.trim().toLowerCase() || "app";
  if (!isHydraConfigured()) {
    return saveInMemory({
      instanceId,
      id: hydraId,
      type: appType,
      title: params.title,
      text: params.content,
      url: params.sourceUrl,
      bucketSlug: params.bucketSlug && bucketSlug,
      row: { kind: "app", url: params.sourceUrl ?? null, appType },
    });
  }
  const now = new Date();

  const pendingId = existing
    ? null
    : await createPendingRow({
        instanceId,
        bucketSlug,
        kind: "app",
        title: params.title,
        hydraId,
        url: params.sourceUrl ?? null,
        appType,
      });

  let result: HydraKnowledgeWriteResult;
  try {
    result = await hydraIngestTextDocument({
      collection: hydraCollectionFor(instanceId),
      source: {
        id: hydraId,
        title: params.title,
        type: appType,
        text: params.content.slice(0, MAX_APP_CONTENT_CHARS),
        ...(params.sourceUrl ? { url: params.sourceUrl } : {}),
        timestamp: now.toISOString(),
        additionalMetadata: { bucket: bucketSlug },
      },
    });
  } catch (err) {
    await settleFailedWrite(pendingId, err);
    throw hydraFailure("store that content", err);
  }

  return finishWrite(instanceId, hydraId, {
    bucketSlug,
    title: params.title,
    url: params.sourceUrl ?? null,
    appType,
    ...writeFields(result, now),
  });
}

export async function findOwnedSource(instanceId: string, id: string) {
  const row = await db.knowledgeSource.findFirst({
    where: { id, instanceId },
    select: { ...knowledgeSourceSelect, hydraId: true },
  });
  if (!row) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Knowledge source not found.",
    });
  }
  return row;
}

export async function resyncUrlSource(instanceId: string, id: string) {
  const row = await findOwnedSource(instanceId, id);
  if (row.kind !== "url" || !row.url) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        row.kind === "app"
          ? "App sources re-sync through your agent - ask it to ingest the item again."
          : "Uploaded files can't be re-fetched - upload a new version instead.",
    });
  }
  return ingestUrl({
    instanceId,
    url: row.url,
    syncDaily: row.syncDaily,
    refresh: true,
  });
}

export async function deleteKnowledgeSourceRow(instanceId: string, id: string) {
  const row = await findOwnedSource(instanceId, id);

  if (isHydraConfigured()) {
    try {
      await hydraDeleteKnowledge({
        collection: hydraCollectionFor(instanceId),
        ids: [row.hydraId],
      });
    } catch (err) {
      // HydraDB won't remove a source mid-indexing. Keep the row so the user
      // can retry, rather than lose track of content that's still there.
      if (err instanceof HydraError && err.status === 409) {
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "This source is still indexing - try removing it again in a moment.",
        });
      }
      // Already gone from HydraDB is fine; anything else keeps the row so the
      // user can retry instead of orphaning indexed content.
      if (!(err instanceof HydraError && err.status === 404)) {
        throw hydraFailure("remove that source", err);
      }
    }
  }

  // Text it has in the built-in memory goes with it, wherever it was added.
  const owner = instanceOwner(instanceId);
  await withOwnerTransaction(owner, async (tx) => {
    await removeItems(owner, "document", [row.hydraId], tx);
    await tx.knowledgeSource.deleteMany({ where: { id: row.id } });
  });
}

const ADD_AGAIN: Record<string, string> = {
  url: "Its text isn't saved here. Re-sync it to read the page again.",
  app: "Its text isn't saved here. Ask your agent to add it again.",
};

// The newest `limit` of the sources a person added, and how many there are in
// all. One that was added while the site had its own HydraDB has its text there:
// it says so instead of "Ready".
export async function listKnowledgeSources(instanceId: string, limit: number) {
  const newestFirst = {
    where: { instanceId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  } satisfies Prisma.KnowledgeSourceFindManyArgs;
  const [all, rows] = await Promise.all([
    db.knowledgeSource.findMany({
      ...newestFirst,
      select: { hydraId: true, status: true },
    }),
    db.knowledgeSource.findMany({
      ...newestFirst,
      select: { ...knowledgeSourceSelect, hydraId: true },
      take: limit,
    }),
  ]);
  const here = isHydraConfigured()
    ? null
    : await storedIds(
        instanceOwner(instanceId),
        "document",
        all.map((row) => row.hydraId),
      );
  const isLost = (row: { hydraId: string; status: string }) =>
    !!here && !here.has(row.hydraId) && row.status !== "failed";
  return {
    total: all.length,
    failed: all.filter((row) => row.status === "failed" || isLost(row)).length,
    sources: rows.map(({ hydraId, ...row }) =>
      isLost({ hydraId, status: row.status })
        ? {
            ...row,
            status: "failed",
            error:
              ADD_AGAIN[row.kind] ??
              "Its text isn't saved here. Remove it and add it again.",
          }
        : row,
    ),
  };
}

// Poll HydraDB for sources still indexing so the list converges without a
// webhook. Bounded per call, and every row polled moves to the back of the
// queue (updatedAt) so a stuck one can never monopolise the slots. Updates are
// conditional on the row being unchanged since it was read: a write that
// finished in the meantime always wins over a stale poll.
export async function refreshPendingStatuses(
  instanceId: string,
): Promise<void> {
  if (!isHydraConfigured()) return;
  const pending = await db.knowledgeSource.findMany({
    where: { instanceId, status: { in: ["queued", "processing"] } },
    select: {
      id: true,
      hydraId: true,
      status: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { updatedAt: "asc" },
    take: MAX_STATUS_REFRESH,
  });
  const now = Date.now();

  await Promise.all(
    pending.map(async (row) => {
      const ifUnchanged = (
        data: Prisma.KnowledgeSourceUpdateManyMutationInput,
      ) =>
        db.knowledgeSource.updateMany({
          where: { id: row.id, updatedAt: row.updatedAt },
          data,
        });
      try {
        const next = await hydraKnowledgeStatus({
          collection: hydraCollectionFor(instanceId),
          id: row.hydraId,
        });
        if (!next.found) {
          // Not in HydraDB (yet). Normal while the upload is still in flight;
          // only give up once it clearly never landed.
          await ifUnchanged(
            now - row.createdAt.getTime() > NEVER_LANDED_AFTER_MS
              ? {
                  status: "failed",
                  error:
                    "This never finished saving. Remove it and add it again.",
                }
              : { updatedAt: new Date() },
          );
        } else if (next.status !== row.status) {
          await ifUnchanged({ status: next.status, error: next.error ?? null });
        } else {
          await ifUnchanged({ updatedAt: new Date() });
        }
      } catch (err) {
        console.error(
          `[knowledge] status refresh failed for ${row.id}:`,
          err instanceof Error ? err.message : err,
        );
        await ifUnchanged({ updatedAt: new Date() }).catch(() => undefined);
      }
    }),
  );
}

// Daily re-fetch of URL sources marked "keep in sync". Never throws: one bad
// page records its error on its own row and the rest carry on. Oldest-synced
// first, so anything left over when the budget runs out goes first next run.
export async function syncDueUrlSources(
  now: Date,
  // Absolute time (ms) after which no new sync may start. The sweeper passes
  // one measured from its own start, since it runs this after dispatching.
  startBy: number = Date.now() + SYNC_BUDGET_MS,
): Promise<number> {
  const due = await db.knowledgeSource.findMany({
    where: {
      kind: "url",
      syncDaily: true,
      OR: [
        { lastSyncedAt: null },
        { lastSyncedAt: { lt: new Date(now.getTime() - RESYNC_AFTER_MS) } },
      ],
    },
    select: { id: true, instanceId: true, url: true },
    orderBy: { lastSyncedAt: { sort: "asc", nulls: "first" } },
    // One extra row tells us whether this run can't cover everything.
    take: SYNC_BATCH + 1,
  });
  if (due.length > SYNC_BATCH) {
    console.warn(
      `[knowledge] more than ${SYNC_BATCH} links due for sync; the rest go first next run`,
    );
  }
  const batch = due.slice(0, SYNC_BATCH);

  let synced = 0;
  let deferred = 0;
  let next = 0;
  const worker = async () => {
    while (next < batch.length) {
      const row = batch[next++]!;
      if (Date.now() > startBy) {
        deferred++;
        continue;
      }
      if (!row.url) continue;
      try {
        await ingestUrl({
          instanceId: row.instanceId,
          url: row.url,
          syncDaily: true,
          refresh: true,
        });
        synced++;
      } catch (err) {
        // None, if it was removed in the meantime.
        await db.knowledgeSource.updateMany({
          where: { id: row.id },
          data: {
            status: "failed",
            error: err instanceof Error ? err.message : "Sync failed",
            // Counts as attempted, so a dead page isn't retried every tick.
            lastSyncedAt: now,
          },
        });
      }
    }
  };
  await Promise.all(Array.from({ length: SYNC_CONCURRENCY }, worker));

  if (deferred > 0) {
    console.warn(
      `[knowledge] sync budget reached; ${deferred} link(s) deferred to the next run`,
    );
  }
  return synced;
}
