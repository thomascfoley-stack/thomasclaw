import "server-only";
import { TRPCError } from "@trpc/server";
import { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { getComposioForUser } from "~/server/clients/composio";
import {
  hydraCollectionFor,
  isHydraConfigured,
} from "~/server/clients/hydradb";
import { instanceIdForUser } from "~/server/api/routers/trustclaw/knowledge-service";
import { kindInfo, sourceKind } from "./kinds";
import {
  emptyExclusions,
  sourceExclusions,
  sourceStatus,
  syncRunStatus,
  type BackfillDays,
  type ListSourcesOutput,
  type SourceExclusions,
  type SourceView,
} from "./sources.schema";
import {
  processPendingDeletes,
  refreshRecordStatuses,
  SYNC_LOCK_TIMEOUT_MS,
} from "./sync-runner";

const RECENT_RUNS = 5;

async function ownedSource(userId: string, sourceId: string) {
  const instanceId = await instanceIdForUser(userId);
  const source = await db.assistantSource.findUnique({
    where: { id: sourceId },
  });
  if (source?.instanceId !== instanceId) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Source not found." });
  }
  return source;
}

function isSyncing(lockedAt: Date | null): boolean {
  if (!lockedAt) return false;
  return Date.now() - lockedAt.getTime() < SYNC_LOCK_TIMEOUT_MS;
}

export async function listSources(userId: string): Promise<ListSourcesOutput> {
  const instanceId = await instanceIdForUser(userId);
  const rows = await db.assistantSource.findMany({
    where: { instanceId },
    orderBy: { createdAt: "asc" },
    include: {
      runs: { orderBy: { startedAt: "desc" }, take: RECENT_RUNS },
    },
  });
  // Settle a few still-indexing records per source so the counts move.
  for (const row of rows) {
    await refreshRecordStatuses({
      sourceId: row.id,
      instanceId,
      limit: 5,
    }).catch(() => undefined);
  }
  const sources: SourceView[] = [];
  for (const row of rows) {
    const [pendingDeletes, indexing] = await Promise.all([
      db.assistantSourceRecord.count({
        where: { sourceId: row.id, deletePending: true, deletedAt: null },
      }),
      db.assistantSourceRecord.count({
        where: {
          sourceId: row.id,
          status: { in: ["queued", "processing"] },
          deletedAt: null,
        },
      }),
    ]);
    const kind = sourceKind.safeParse(row.kind);
    if (!kind.success) continue;
    sources.push({
      id: row.id,
      kind: kind.data,
      label: kindInfo(kind.data).label,
      toolkitSlug: row.toolkitSlug,
      connectedAccountId: row.connectedAccountId,
      status: sourceStatus.catch("paused").parse(row.status),
      syncing: isSyncing(row.syncLockedAt),
      backfillDays: row.backfillDays,
      backfillCompletedAt: row.backfillCompletedAt?.toISOString() ?? null,
      exclusions: sourceExclusions
        .catch(emptyExclusions)
        .parse(row.exclusions ?? {}),
      recordCount: row.recordCount,
      pendingDeletes,
      indexing,
      lastSyncStartedAt: row.lastSyncStartedAt?.toISOString() ?? null,
      lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
      lastError: row.lastError,
      lastErrorAt: row.lastErrorAt?.toISOString() ?? null,
      recentRuns: row.runs.map((run) => ({
        id: run.id,
        trigger: run.trigger,
        status: syncRunStatus.catch("failed").parse(run.status),
        startedAt: run.startedAt.toISOString(),
        finishedAt: run.finishedAt?.toISOString() ?? null,
        fetched: run.fetched,
        ingested: run.ingested,
        unchanged: run.unchanged,
        deleted: run.deleted,
        failed: run.failed,
        error: run.error,
      })),
    });
  }
  return { sources, hydraConfigured: isHydraConfigured() };
}

export async function enableSource(
  userId: string,
  input: {
    connectedAccountId: string;
    kind: string;
    backfillDays: BackfillDays;
    exclusions: SourceExclusions;
  },
): Promise<{ sourceId: string }> {
  if (!isHydraConfigured()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "HydraDB is not configured, so sources cannot be indexed.",
    });
  }
  const kind = sourceKind.parse(input.kind);
  const info = kindInfo(kind);
  const context = await getComposioForUser(userId);
  // The account must be one of this user's own connections for this
  // toolkit; an id from anywhere else is rejected before anything is stored.
  const accounts = await context.client.connectedAccounts.list({
    userIds: [context.composioUserId],
    toolkitSlugs: [info.toolkitSlug],
  });
  const account = accounts.items.find(
    (item) => item.id === input.connectedAccountId,
  );
  if (!account) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "That connected account is not one of yours.",
    });
  }
  if (account.status !== "ACTIVE" || account.isDisabled) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `The ${info.toolkitSlug} connection is ${account.status.toLowerCase()}. Reconnect it in Toolkits first.`,
    });
  }
  const source = await db.assistantSource.upsert({
    where: {
      instanceId_connectedAccountId_kind: {
        instanceId: context.instanceId,
        connectedAccountId: account.id,
        kind,
      },
    },
    create: {
      instanceId: context.instanceId,
      toolkitSlug: info.toolkitSlug,
      connectedAccountId: account.id,
      kind,
      status: "active",
      backfillDays: input.backfillDays,
      exclusions: input.exclusions,
    },
    update: {
      status: "active",
      backfillDays: input.backfillDays,
      exclusions: input.exclusions,
      checkpoint: Prisma.DbNull,
      backfillCompletedAt: null,
      lastError: null,
      lastErrorAt: null,
    },
    select: { id: true },
  });
  return { sourceId: source.id };
}

export async function updateSource(
  userId: string,
  input: {
    sourceId: string;
    backfillDays?: BackfillDays;
    exclusions?: SourceExclusions;
  },
): Promise<void> {
  const source = await ownedSource(userId, input.sourceId);
  await db.assistantSource.update({
    where: { id: source.id },
    data: {
      ...(input.backfillDays !== undefined
        ? { backfillDays: input.backfillDays }
        : {}),
      ...(input.exclusions !== undefined
        ? { exclusions: input.exclusions }
        : {}),
    },
  });
}

export async function setSourcePaused(
  userId: string,
  sourceId: string,
  paused: boolean,
): Promise<void> {
  const source = await ownedSource(userId, sourceId);
  if (source.status === "revoked" || source.status === "disconnected") {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Enable the source again from the inventory to resume it.",
    });
  }
  // Pausing clears the lock too: a sync in flight loses its lease at its
  // next checkpoint write and stops without advancing.
  await db.assistantSource.update({
    where: { id: source.id },
    data: paused
      ? { status: "paused", syncLockedAt: null, syncLockedBy: null }
      : { status: "active" },
  });
}

export async function requireSyncable(
  userId: string,
  sourceId: string,
): Promise<{ sourceId: string }> {
  const source = await ownedSource(userId, sourceId);
  if (source.status !== "active") {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Only active sources can be synced.",
    });
  }
  if (isSyncing(source.syncLockedAt)) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "A sync is already running for this source.",
    });
  }
  return { sourceId: source.id };
}

// Stop monitoring and remove everything indexed for the source. Records are
// flagged first (durable intent), then deleted in HydraDB with strict
// confirmation; the row itself goes only once nothing is left pending, so a
// partial purge stays visible instead of vanishing.
export async function removeSource(
  userId: string,
  sourceId: string,
  deadlineAt: number,
): Promise<{ removed: boolean; remaining: number }> {
  const source = await ownedSource(userId, sourceId);
  await db.$transaction([
    db.assistantSource.update({
      where: { id: source.id },
      data: {
        status: "disconnected",
        syncLockedAt: null,
        syncLockedBy: null,
        checkpoint: Prisma.DbNull,
      },
    }),
    db.assistantSourceRecord.updateMany({
      where: { sourceId: source.id, deletedAt: null },
      data: { deletePending: true },
    }),
  ]);
  const result = await processPendingDeletes({
    sourceId: source.id,
    collection: hydraCollectionFor(source.instanceId),
    deadlineAt,
  });
  if (result.remaining === 0) {
    await db.assistantSource.delete({ where: { id: source.id } });
    return { removed: true, remaining: 0 };
  }
  await db.assistantSource.update({
    where: { id: source.id },
    data: {
      lastError:
        result.error ??
        "Some indexed items are still being removed; this finishes automatically.",
      lastErrorAt: new Date(),
    },
  });
  return { removed: false, remaining: result.remaining };
}
