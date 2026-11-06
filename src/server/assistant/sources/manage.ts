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
import { recordActivityForUser } from "~/server/api/routers/trustclaw/activity-memory";
import { spaceCollection } from "~/server/office/spaces/access";
import { requireCompanyMembership } from "~/server/office/spaces/company";
import { firstName, logSpaceEvent } from "~/server/office/spaces/log";
import { purgeCompanyCopies } from "./company-share";
import { kindInfo, sourceKind } from "./kinds";
import {
  backfillLabel,
  emptyExclusions,
  widensBackfill,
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
    const [pendingDeletes, indexing, companyCount] = await Promise.all([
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
      db.assistantSourceRecord.count({
        where: { sourceId: row.id, companyHydraId: { not: null } },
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
        shared: run.shared,
        error: run.error,
      })),
      shareWithCompany: row.shareWithCompany,
      companyShare: kindInfo(kind.data).companyShare,
      companyCount,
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
    restart?: boolean;
  },
): Promise<{ syncNow: boolean }> {
  const source = await ownedSource(userId, input.sourceId);
  const before = sourceExclusions
    .catch(emptyExclusions)
    .parse(source.exclusions ?? {});
  const readsEverything =
    input.exclusions?.allConversations === true && !before.allConversations;
  if (readsEverything && source.shareWithCompany) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Stop sharing this source with the company brain before including direct messages.",
    });
  }
  // A wider window or a wider Slack scope needs a new pass from the start;
  // what is already indexed is skipped as unchanged. The lock is cleared like
  // a pause so a sync in flight can't write its later checkpoint over this.
  const restart =
    input.restart === true ||
    readsEverything ||
    (input.backfillDays !== undefined &&
      widensBackfill(source.backfillDays, input.backfillDays));
  await db.assistantSource.update({
    where: { id: source.id },
    data: {
      ...(input.backfillDays !== undefined
        ? { backfillDays: input.backfillDays }
        : {}),
      ...(input.exclusions !== undefined
        ? { exclusions: input.exclusions }
        : {}),
      ...(restart
        ? {
            checkpoint: Prisma.DbNull,
            backfillCompletedAt: null,
            syncLockedAt: null,
            syncLockedBy: null,
          }
        : {}),
    },
  });
  return { syncNow: restart && source.status === "active" };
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
        shareWithCompany: false,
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
  // Its copies in the company brain go too, before the row (and the ledger
  // that names them) does.
  const company = await purgeCompanyCopies({
    sourceId: source.id,
    everything: true,
    deadlineAt,
  });
  const remaining = result.remaining + company.remaining;
  if (remaining === 0) {
    await db.assistantSource.delete({ where: { id: source.id } });
    return { removed: true, remaining: 0 };
  }
  await db.assistantSource.update({
    where: { id: source.id },
    data: {
      lastError:
        result.error ??
        company.error ??
        "Some indexed items are still being removed; this finishes automatically.",
      lastErrorAt: new Date(),
    },
  });
  return { removed: false, remaining };
}

// "Share with the company brain", employees only: requireCompanyMembership
// answers NOT_FOUND for anyone else, like any space they aren't in. Mail and
// calendar kinds are never offered.
//
// On: the switch, and the checkpoint goes back to the start of the backfill
// window so the next sync copies what is already indexed (the personal
// writes are skipped as unchanged). The lock is cleared like a pause, so a
// sync already running loses its lease instead of writing its later
// checkpoint over the reset. The caller starts that sync.
// Off: the switch, then every copy is strictly deleted from the company
// brain; what HydraDB doesn't release now goes on the next sync or sweep.
export async function setSourceCompanyShare(
  user: {
    id: string;
    email: string;
    emailVerified: boolean;
    name?: string | null;
  },
  input: { sourceId: string; share: boolean },
  deadlineAt: number,
): Promise<{ shared: boolean; remaining: number; syncNow: boolean }> {
  const membership = await requireCompanyMembership(user);
  const source = await ownedSource(user.id, input.sourceId);
  const kind = sourceKind.parse(source.kind);
  const info = kindInfo(kind);
  const who = firstName(user.name);
  const space = membership.space;

  if (input.share) {
    if (info.companyShare === null) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: `${info.label} stays private; it can't be shared with the company brain.`,
      });
    }
    if (source.status !== "active" && source.status !== "paused") {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Enable the source again before sharing it.",
      });
    }
    if (
      sourceExclusions.catch(emptyExclusions).parse(source.exclusions ?? {})
        .allConversations
    ) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message:
          "This Slack source reads direct messages, so it stays private. Enable a channels-only Slack source to share with the company brain.",
      });
    }
    if (!isHydraConfigured()) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "HydraDB is not configured, so nothing can be shared.",
      });
    }
    if (source.shareWithCompany) {
      return { shared: true, remaining: 0, syncNow: false };
    }
    await db.assistantSource.update({
      where: { id: source.id },
      data: {
        shareWithCompany: true,
        checkpoint: Prisma.DbNull,
        backfillCompletedAt: null,
        syncLockedAt: null,
        syncLockedBy: null,
      },
    });
    await logSpaceEvent(space.id, {
      userId: user.id,
      kind: "sharing_on",
      label: `${who} started sharing ${info.label} with the company brain`,
    });
    recordActivityForUser(user.id, {
      kind: "space",
      title: `Shared ${info.label} with the ${space.name} company brain`,
      text: `Every item of this Assistant source (${backfillLabel(source.backfillDays).toLowerCase()}, then new ones as they sync) is copied into the company brain with ${who}'s name on it. ${info.companyShare}`,
      key: `source_share_${source.id}`,
    });
    return { shared: true, remaining: 0, syncNow: source.status === "active" };
  }

  if (source.shareWithCompany) {
    await db.assistantSource.update({
      where: { id: source.id },
      data: { shareWithCompany: false },
    });
  }
  const result = await purgeCompanyCopies({
    sourceId: source.id,
    brain: { spaceId: space.id, collection: spaceCollection(membership) },
    everything: true,
    deadlineAt,
  });
  if (source.shareWithCompany || result.removed > 0) {
    await logSpaceEvent(space.id, {
      userId: user.id,
      kind: "sharing_off",
      label: `${who} stopped sharing ${info.label}; ${result.removed} ${result.removed === 1 ? "item" : "items"} removed${result.remaining > 0 ? `, ${result.remaining} still going` : ""}`,
    });
    recordActivityForUser(user.id, {
      kind: "space",
      title: `Stopped sharing ${info.label} with the ${space.name} company brain`,
      text: `Everything this Assistant source put in the company brain is being deleted from it; ${who}'s own copy stays.`,
      key: `source_share_${source.id}`,
    });
  }
  return { shared: false, remaining: result.remaining, syncNow: false };
}
