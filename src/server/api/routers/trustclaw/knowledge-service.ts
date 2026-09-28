import { createHash, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { db } from "~/server/clients/db";
import {
  HydraError,
  hydraCollectionFor,
  hydraDeleteKnowledge,
  hydraIngestAppKnowledge,
  hydraIngestKnowledgeFile,
  hydraKnowledgeStatus,
  isHydraConfigured,
  type HydraKnowledgeWriteResult,
} from "~/server/clients/hydradb";
import { fetchPublicPage, WebFetchError } from "~/server/clients/web-fetch";
import { ensureBucketsSeeded } from "./bucket-service";
import {
  hasAllowedExtension,
  KNOWLEDGE_MAX_UPLOAD_BYTES,
  KNOWLEDGE_UPLOAD_EXTENSIONS,
} from "./knowledge-limits";
import { DEFAULT_MEMORY_BUCKET } from "./memory-buckets";

// Split of responsibilities: HydraDB (the knowledge layer) stores, parses and
// indexes the content; the KnowledgeSource row in Neon (the operational store)
// only records where it came from, which bucket it belongs to, its indexing
// state and its sync schedule. Content is never written to Neon.

// A single app item is indexed as one document - keep it bounded.
const MAX_APP_CONTENT_CHARS = 300_000;

// Daily cron fires anywhere in a 60-minute window on Hobby; a source synced
// "yesterday" must still count as due today.
const RESYNC_AFTER_MS = 20 * 60 * 60 * 1000;
const MAX_STATUS_REFRESH = 10;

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

export function requireHydraForKnowledge(): void {
  if (!isHydraConfigured()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Knowledge ingestion needs HydraDB. Set HYDRADB_API_KEY and HYDRADB_DATABASE.",
    });
  }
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
    message: `HydraDB couldn't ${action}: ${detail}`,
  });
}

function writeFields(result: HydraKnowledgeWriteResult, now: Date) {
  return {
    status: result.status,
    error: result.error ?? null,
    lastSyncedAt: now,
  };
}

export async function ingestUploadedFile(params: {
  instanceId: string;
  bucketSlug?: string;
  file: File;
}) {
  requireHydraForKnowledge();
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

  let result: HydraKnowledgeWriteResult;
  try {
    result = await hydraIngestKnowledgeFile({
      id: hydraId,
      collection: hydraCollectionFor(instanceId),
      file,
      fileName: file.name,
    });
  } catch (err) {
    // Nothing was stored, so there's no row to keep - surface it instead.
    throw hydraFailure("store that file", err);
  }

  return db.knowledgeSource.create({
    data: {
      instanceId,
      bucketSlug,
      kind: "file",
      title: file.name,
      hydraId: result.id,
      fileName: file.name,
      mimeType: file.type || null,
      sizeBytes: file.size,
      ...writeFields(result, new Date()),
    },
    select: knowledgeSourceSelect,
  });
}

export async function ingestUrl(params: {
  instanceId: string;
  bucketSlug?: string;
  url: string;
  syncDaily: boolean;
}) {
  requireHydraForKnowledge();
  const { instanceId, syncDaily } = params;

  let normalized: string;
  try {
    normalized = normalizeSourceUrl(params.url);
  } catch {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "That doesn't look like a valid link.",
    });
  }

  const bucketSlug = await resolveKnowledgeBucket(
    instanceId,
    params.bucketSlug,
  );
  const hydraId = urlHydraId(instanceId, normalized);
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
        : await hydraIngestAppKnowledge({
            collection,
            source: {
              id: hydraId,
              title: page.title,
              type: "webpage",
              text: page.text,
              url: page.finalUrl,
              timestamp: now.toISOString(),
              additionalMetadata: { bucket: bucketSlug },
            },
          });
  } catch (err) {
    throw hydraFailure("store that page", err);
  }

  return db.knowledgeSource.upsert({
    where: { instanceId_hydraId: { instanceId, hydraId } },
    create: {
      instanceId,
      bucketSlug,
      kind: "url",
      title: page.title,
      hydraId,
      url: normalized,
      mimeType: page.kind === "file" ? page.mimeType : "text/html",
      syncDaily,
      ...writeFields(result, now),
    },
    update: {
      bucketSlug,
      title: page.title,
      syncDaily,
      ...writeFields(result, now),
    },
    select: knowledgeSourceSelect,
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
  requireHydraForKnowledge();
  const { instanceId } = params;

  const bucketSlug = await resolveKnowledgeBucket(
    instanceId,
    params.bucketSlug,
  );
  const hydraId = appHydraId(instanceId, params.sourceKey);
  const appType = params.appType.trim().toLowerCase() || "app";
  const now = new Date();

  let result: HydraKnowledgeWriteResult;
  try {
    result = await hydraIngestAppKnowledge({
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
    throw hydraFailure("store that content", err);
  }

  return db.knowledgeSource.upsert({
    where: { instanceId_hydraId: { instanceId, hydraId } },
    create: {
      instanceId,
      bucketSlug,
      kind: "app",
      title: params.title,
      hydraId,
      url: params.sourceUrl ?? null,
      appType,
      ...writeFields(result, now),
    },
    update: {
      bucketSlug,
      title: params.title,
      url: params.sourceUrl ?? null,
      appType,
      ...writeFields(result, now),
    },
    select: knowledgeSourceSelect,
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
    bucketSlug: row.bucketSlug,
    url: row.url,
    syncDaily: row.syncDaily,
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
      // Already gone from HydraDB is fine; anything else keeps the row so the
      // user can retry instead of orphaning indexed content.
      if (!(err instanceof HydraError && err.status === 404)) {
        throw hydraFailure("remove that source", err);
      }
    }
  }

  await db.knowledgeSource.delete({ where: { id: row.id } });
}

// Poll HydraDB for sources still indexing so the list converges without a
// webhook. Bounded per call; failures leave the row as-is for the next poll.
export async function refreshPendingStatuses(
  instanceId: string,
): Promise<void> {
  if (!isHydraConfigured()) return;
  const pending = await db.knowledgeSource.findMany({
    where: { instanceId, status: { in: ["queued", "processing"] } },
    select: { id: true, hydraId: true, status: true },
    orderBy: { updatedAt: "asc" },
    take: MAX_STATUS_REFRESH,
  });

  await Promise.all(
    pending.map(async (row) => {
      try {
        const next = await hydraKnowledgeStatus({
          collection: hydraCollectionFor(instanceId),
          id: row.hydraId,
        });
        if (next.status !== row.status) {
          await db.knowledgeSource.update({
            where: { id: row.id },
            data: { status: next.status, error: next.error ?? null },
          });
        }
      } catch (err) {
        console.error(
          `[knowledge] status refresh failed for ${row.id}:`,
          err instanceof Error ? err.message : err,
        );
      }
    }),
  );
}

// Daily re-fetch of URL sources marked "keep in sync". Never throws: one bad
// page records its error on its own row and the rest carry on.
export async function syncDueUrlSources(
  now: Date,
  limit = 25,
): Promise<number> {
  if (!isHydraConfigured()) return 0;
  const due = await db.knowledgeSource.findMany({
    where: {
      kind: "url",
      syncDaily: true,
      OR: [
        { lastSyncedAt: null },
        { lastSyncedAt: { lt: new Date(now.getTime() - RESYNC_AFTER_MS) } },
      ],
    },
    select: { id: true, instanceId: true, url: true, bucketSlug: true },
    orderBy: { lastSyncedAt: "asc" },
    take: limit,
  });

  let synced = 0;
  for (const row of due) {
    if (!row.url) continue;
    try {
      await ingestUrl({
        instanceId: row.instanceId,
        bucketSlug: row.bucketSlug,
        url: row.url,
        syncDaily: true,
      });
      synced++;
    } catch (err) {
      await db.knowledgeSource.update({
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
  return synced;
}
