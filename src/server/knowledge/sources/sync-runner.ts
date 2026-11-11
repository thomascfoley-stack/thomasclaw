import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { getComposioForInstance } from "~/server/clients/composio";
import {
  hydraCollectionFor,
  hydraIngestAppKnowledgeBatch,
  hydraKnowledgeStatus,
  isHydraConfigured,
} from "~/server/clients/hydradb";
import { sourceAppItem } from "./app-item";
import { adapterFor } from "./adapters";
import type { SourceItem } from "./adapters/types";
import {
  companyWriterFor,
  logCompanyShareRun,
  purgeCompanyCopies,
  shareCompanyPage,
  type CompanyCandidate,
  type CompanyWriter,
} from "./company-share";
import { createSourceReader, SourceReadError } from "./composio-reader";
import { contentHash, sourceRecordHydraId } from "./ids";
import { sourceKind, type SourceKind } from "./kinds";
import { hasTime, strictDeleteRows } from "./removal";
import { sourceExclusions } from "./sources.schema";

// A claim older than this is treated as dead (function killed mid-sync) and
// can be taken over, same as CronJob locks.
export const SYNC_LOCK_TIMEOUT_MS = 10 * 60 * 1000;
const HYDRA_BATCH = 10;
const DELETE_BATCH = 50;
const NEVER_LANDED_AFTER_MS = 15 * 60 * 1000;
export const RATE_LIMIT_BACKOFF_MS = 90_000;
export const REVOKED_MESSAGE =
  "The connected account is no longer active for this user. Monitoring stopped and indexed data is being removed.";

export type SyncTrigger = "manual" | "cron" | "webhook";

export type SyncOutcome =
  | { status: "skipped"; reason: "not_claimable" }
  | {
      status: "succeeded" | "partial" | "failed";
      runId: string;
      fetched: number;
      ingested: number;
      unchanged: number;
      deleted: number;
      failed: number;
      shared: number;
      more: boolean;
      // Pages whose checkpoint was saved: progress even when a page held
      // nothing new (a skipped channel, an all-unchanged page).
      pages: number;
      // Set when the provider rate-limited the run: wait this long before
      // the next one.
      retryAfterMs: number | null;
      error: string | null;
    };

class SyncDeadline extends Error {
  constructor() {
    super("deadline");
    this.name = "SyncDeadline";
  }
}

class SyncFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncFailure";
  }
}

function errorText(error: unknown): string {
  if (error instanceof SourceReadError) {
    return error.code === "deadline"
      ? "The provider did not answer in time."
      : error.message;
  }
  if (error instanceof Error) return error.message.slice(0, 500);
  return "Unknown error";
}

interface Counts {
  fetched: number;
  ingested: number;
  unchanged: number;
  deleted: number;
  failed: number;
  shared: number;
}

// Strict HydraDB deletes for records flagged deletePending (removal.ts): a
// 404 counts as removed, a 409 (still indexing) keeps the flag for the next
// sync, any other error stops this batch without clearing flags. Copies in
// the company brain are removed separately (company-share.ts), so a record
// can be settled here while its copy there still waits.
export async function processPendingDeletes(params: {
  sourceId: string;
  collection: string;
  deadlineAt: number;
}): Promise<{ deleted: number; remaining: number; error: string | null }> {
  let deleted = 0;
  let error: string | null = null;
  while (hasTime(params.deadlineAt)) {
    const pending = await db.assistantSourceRecord.findMany({
      where: {
        sourceId: params.sourceId,
        deletePending: true,
        deletedAt: null,
      },
      select: { id: true, hydraId: true },
      orderBy: { updatedAt: "asc" },
      take: DELETE_BATCH,
    });
    if (pending.length === 0) break;
    const settled = await strictDeleteRows({
      collection: params.collection,
      rows: pending,
      deadlineAt: params.deadlineAt,
    });
    const confirmed = settled.confirmed;
    error = settled.error;
    if (confirmed.length > 0) {
      const now = new Date();
      await db.assistantSourceRecord.updateMany({
        where: { id: { in: confirmed } },
        data: { deletePending: false, deletedAt: now, status: "deleted" },
      });
      deleted += confirmed.length;
    }
    if (error || confirmed.length < pending.length) break;
  }
  const remaining = await db.assistantSourceRecord.count({
    where: { sourceId: params.sourceId, deletePending: true, deletedAt: null },
  });
  return { deleted, remaining, error };
}

async function recordPage(params: {
  sourceId: string;
  instanceId: string;
  kind: SourceKind;
  toolkitSlug: string;
  collection: string;
  items: SourceItem[];
  deadlineAt: number;
}): Promise<{
  ingested: number;
  unchanged: number;
  failed: number;
  // Items whose copy in the company brain isn't settled for this content,
  // for the caller to share when the source is shared.
  companyCandidates: CompanyCandidate[];
}> {
  const counts = {
    ingested: 0,
    unchanged: 0,
    failed: 0,
    companyCandidates: [] as CompanyCandidate[],
  };
  const byId = new Map<string, SourceItem>();
  for (const item of params.items) byId.set(item.externalId, item);
  const unique = [...byId.values()];
  if (unique.length === 0) return counts;

  const existing = await db.assistantSourceRecord.findMany({
    where: {
      sourceId: params.sourceId,
      externalId: { in: unique.map((item) => item.externalId) },
    },
    select: {
      externalId: true,
      contentHash: true,
      status: true,
      deletedAt: true,
      companyHash: true,
    },
  });
  const previous = new Map(existing.map((row) => [row.externalId, row]));

  const pending: { item: SourceItem; hash: string; hydraId: string }[] = [];
  for (const item of unique) {
    const hash = contentHash([
      item.version,
      item.title,
      item.text,
      item.url ?? "",
    ]);
    const prior = previous.get(item.externalId);
    const hydraId = sourceRecordHydraId(
      params.instanceId,
      params.kind,
      item.externalId,
    );
    if (prior?.companyHash !== hash) {
      counts.companyCandidates.push({ item, hash, hydraId });
    }
    if (
      prior?.contentHash === hash &&
      prior.deletedAt === null &&
      prior.status !== "failed"
    ) {
      counts.unchanged += 1;
      continue;
    }
    pending.push({ item, hash, hydraId });
  }

  for (let offset = 0; offset < pending.length; offset += HYDRA_BATCH) {
    if (!hasTime(params.deadlineAt)) throw new SyncDeadline();
    const batch = pending.slice(offset, offset + HYDRA_BATCH);
    const items = batch.map(({ item, hydraId }) =>
      sourceAppItem({
        id: hydraId,
        kind: params.kind,
        externalId: item.externalId,
        title: item.title.slice(0, 500),
        text: item.text,
        url: item.url,
        timestamp: (item.occurredAt ?? new Date()).toISOString(),
        additionalMetadata: {
          bucket: "assistant",
          source: params.kind,
          doc_type: params.toolkitSlug,
          ...item.metadata,
        },
      }),
    );
    let results: Awaited<ReturnType<typeof hydraIngestAppKnowledgeBatch>>;
    try {
      results = await hydraIngestAppKnowledgeBatch({
        collection: params.collection,
        items,
      });
    } catch (error) {
      const message = errorText(error);
      results = batch.map(({ hydraId }) => ({
        id: hydraId,
        status: "failed" as const,
        error: message,
      }));
    }
    for (const [index, entry] of batch.entries()) {
      const result =
        results.find((row) => row.id === entry.hydraId) ?? results[index];
      const status = result?.status ?? "failed";
      const error = result?.error ?? null;
      const data = {
        hydraId: entry.hydraId,
        version: entry.item.version.slice(0, 500),
        contentHash: entry.hash,
        title: entry.item.title.slice(0, 500),
        url: entry.item.url,
        occurredAt: entry.item.occurredAt,
        status,
        error,
        deletePending: false,
        deletedAt: null,
      };
      await db.assistantSourceRecord.upsert({
        where: {
          sourceId_externalId: {
            sourceId: params.sourceId,
            externalId: entry.item.externalId,
          },
        },
        create: {
          sourceId: params.sourceId,
          instanceId: params.instanceId,
          externalId: entry.item.externalId,
          ...data,
        },
        update: data,
      });
      if (status === "failed") counts.failed += 1;
      else counts.ingested += 1;
    }
  }
  return counts;
}

// Poll HydraDB for records still indexing so the UI shows a settled state.
export async function refreshRecordStatuses(params: {
  sourceId: string;
  instanceId: string;
  limit: number;
}): Promise<void> {
  const rows = await db.assistantSourceRecord.findMany({
    where: {
      sourceId: params.sourceId,
      status: { in: ["queued", "processing"] },
      deletedAt: null,
    },
    select: { id: true, hydraId: true, updatedAt: true, createdAt: true },
    orderBy: { updatedAt: "asc" },
    take: params.limit,
  });
  if (rows.length === 0) return;
  const collection = hydraCollectionFor(params.instanceId);
  for (const row of rows) {
    try {
      const result = await hydraKnowledgeStatus({
        collection,
        id: row.hydraId,
      });
      if (
        !result.found &&
        Date.now() - row.createdAt.getTime() > NEVER_LANDED_AFTER_MS
      ) {
        await db.assistantSourceRecord.updateMany({
          where: { id: row.id, updatedAt: row.updatedAt },
          data: {
            status: "failed",
            error: "HydraDB never confirmed this item.",
          },
        });
        continue;
      }
      if (result.status === "queued" && !result.found) continue;
      await db.assistantSourceRecord.updateMany({
        where: { id: row.id, updatedAt: row.updatedAt },
        data: { status: result.status, error: result.error ?? null },
      });
    } catch {
      return;
    }
  }
}

export async function syncSource(params: {
  sourceId: string;
  trigger: SyncTrigger;
  deadlineAt: number;
  now?: Date;
}): Promise<SyncOutcome> {
  const now = params.now ?? new Date();
  const token = `sync_${randomUUID()}`;
  const staleBefore = new Date(now.getTime() - SYNC_LOCK_TIMEOUT_MS);
  const claimed = await db.assistantSource.updateMany({
    where: {
      id: params.sourceId,
      status: "active",
      OR: [{ syncLockedAt: null }, { syncLockedAt: { lt: staleBefore } }],
    },
    data: { syncLockedAt: now, syncLockedBy: token, lastSyncStartedAt: now },
  });
  if (claimed.count === 0)
    return { status: "skipped", reason: "not_claimable" };

  await db.assistantSyncRun.updateMany({
    where: {
      sourceId: params.sourceId,
      status: "running",
      startedAt: { lt: staleBefore },
    },
    data: {
      status: "failed",
      finishedAt: now,
      error: "Sync interrupted (function terminated)",
    },
  });

  const source = await db.assistantSource.findUnique({
    where: { id: params.sourceId },
    include: { instance: { select: { id: true, userId: true } } },
  });
  if (!source) return { status: "skipped", reason: "not_claimable" };

  const run = await db.assistantSyncRun.create({
    data: {
      sourceId: source.id,
      instanceId: source.instanceId,
      trigger: params.trigger,
      status: "running",
      startedAt: now,
    },
    select: { id: true },
  });

  const counts: Counts = {
    fetched: 0,
    ingested: 0,
    unchanged: 0,
    deleted: 0,
    failed: 0,
    shared: 0,
  };
  const notices: string[] = [];
  let error: string | null = null;
  let more = false;
  let rateLimited = false;
  let pages = 0;
  let leaseLost = false;
  let revoked = false;
  // Copies the company brain didn't confirm: the checkpoint stayed before
  // their page, which the next sync reads again.
  let companyHeld = 0;
  let writer: CompanyWriter | null = null;

  try {
    if (!isHydraConfigured())
      throw new SyncFailure(
        "HydraDB is not configured, so nothing can be indexed.",
      );
    const kind = sourceKind.parse(source.kind);
    const adapter = adapterFor(kind);
    const exclusions = sourceExclusions.parse(source.exclusions ?? {});
    const [context, user] = await Promise.all([
      getComposioForInstance(source.instanceId),
      db.user.findUnique({
        where: { id: source.instance.userId },
        select: { timezone: true },
      }),
    ]);
    const timezone = user?.timezone ?? "UTC";
    writer = await companyWriterFor({
      id: source.id,
      kind: source.kind,
      // A Slack source that reads direct messages never copies anything to
      // the company brain, whatever the switch says.
      shareWithCompany:
        source.shareWithCompany && exclusions.allConversations !== true,
      userId: source.instance.userId,
    });
    // Copies are removed through the owner's membership while they share;
    // otherwise the company brain is looked up only if there is one to remove.
    const companyBrain = writer ?? undefined;

    // Ownership check on every sync: the account must still be one of this
    // user's connections and active. Anything else is a revocation.
    const accounts = await context.client.connectedAccounts.list({
      userIds: [context.composioUserId],
      toolkitSlugs: [adapter.toolkitSlug],
    });
    const account = accounts.items.find(
      (item) => item.id === source.connectedAccountId,
    );
    if (account?.status !== "ACTIVE" || account.isDisabled) {
      revoked = true;
      await db.assistantSourceRecord.updateMany({
        where: { sourceId: source.id, deletedAt: null },
        data: { deletePending: true },
      });
      await db.assistantSource.updateMany({
        where: { id: source.id, syncLockedBy: token },
        data: {
          status: "revoked",
          // Re-enabling starts private; sharing is chosen again.
          shareWithCompany: false,
          lastError: REVOKED_MESSAGE,
          lastErrorAt: new Date(),
          syncLockedAt: null,
          syncLockedBy: null,
        },
      });
      const collection = hydraCollectionFor(source.instanceId);
      const purge = await processPendingDeletes({
        sourceId: source.id,
        collection,
        deadlineAt: params.deadlineAt,
      });
      counts.deleted += purge.deleted;
      await purgeCompanyCopies({
        sourceId: source.id,
        brain: companyBrain,
        everything: true,
        deadlineAt: params.deadlineAt,
      });
      writer = null;
      throw new SyncFailure(REVOKED_MESSAGE);
    }

    const reader = createSourceReader({
      context,
      accountId: source.connectedAccountId,
      allowedSlugs: adapter.readSlugs,
      deadlineAt: params.deadlineAt,
    });
    const collection = hydraCollectionFor(source.instanceId);

    const purge = await processPendingDeletes({
      sourceId: source.id,
      collection,
      deadlineAt: params.deadlineAt,
    });
    counts.deleted += purge.deleted;
    if (purge.error) notices.push(`Removal pending: ${purge.error}`);
    const companyPurge = await purgeCompanyCopies({
      sourceId: source.id,
      brain: companyBrain,
      everything: writer === null,
      deadlineAt: params.deadlineAt,
    });
    if (companyPurge.error)
      notices.push(`Company brain removal pending: ${companyPurge.error}`);

    let checkpoint: Prisma.JsonValue | Prisma.InputJsonValue | null =
      source.checkpoint;
    let passCompleted = false;
    while (hasTime(params.deadlineAt)) {
      const page = await adapter.fetchPage({
        reader,
        checkpoint,
        backfillDays: source.backfillDays,
        exclusions,
        now: new Date(),
        timezone,
      });
      notices.push(...page.notices);
      counts.fetched += page.items.length;
      const written = await recordPage({
        sourceId: source.id,
        instanceId: source.instanceId,
        kind,
        toolkitSlug: adapter.toolkitSlug,
        collection,
        items: page.items,
        deadlineAt: params.deadlineAt,
      });
      counts.ingested += written.ingested;
      counts.unchanged += written.unchanged;
      counts.failed += written.failed;
      if (writer && written.companyCandidates.length > 0) {
        // Turned off since the sync started: stop copying and take out what
        // this run already put there.
        const stillShared = await db.assistantSource.count({
          where: { id: source.id, shareWithCompany: true },
        });
        if (stillShared === 0) {
          await purgeCompanyCopies({
            sourceId: source.id,
            brain: writer,
            everything: true,
            deadlineAt: params.deadlineAt,
          });
          writer = null;
        } else {
          const copied = await shareCompanyPage({
            sourceId: source.id,
            writer,
            candidates: written.companyCandidates,
            deadlineAt: params.deadlineAt,
            now: new Date(),
          });
          counts.shared += copied.shared;
          if (copied.rejected > 0)
            notices.push(
              `HydraDB refused ${copied.rejected} item(s) for the company brain; they stay in your own memory.`,
            );
          if (copied.outOfTime) throw new SyncDeadline();
          if (copied.unconfirmed > 0) {
            companyHeld += copied.unconfirmed;
            notices.push(
              `The company brain didn't confirm ${copied.unconfirmed} item(s)${copied.error ? ` (${copied.error})` : ""}; they are read again on the next sync.`,
            );
          }
        }
      }
      if (page.deletedExternalIds.length > 0) {
        await db.assistantSourceRecord.updateMany({
          where: {
            sourceId: source.id,
            externalId: { in: page.deletedExternalIds },
            deletedAt: null,
          },
          data: { deletePending: true },
        });
        const removal = await processPendingDeletes({
          sourceId: source.id,
          collection,
          deadlineAt: params.deadlineAt,
        });
        counts.deleted += removal.deleted;
        if (removal.error) notices.push(`Removal pending: ${removal.error}`);
        const companyRemoval = await purgeCompanyCopies({
          sourceId: source.id,
          brain: companyBrain,
          everything: writer === null,
          deadlineAt: params.deadlineAt,
        });
        if (companyRemoval.error)
          notices.push(
            `Company brain removal pending: ${companyRemoval.error}`,
          );
      }
      // Both copies of the page must be durable before its checkpoint is.
      if (companyHeld > 0) break;
      // The page is durable only now. A lost lease (paused, removed, or taken
      // over after a stall) means this checkpoint must not be written.
      const saved = await db.assistantSource.updateMany({
        where: { id: source.id, syncLockedBy: token, status: "active" },
        data: {
          checkpoint: page.checkpoint,
          ...(page.passCompleted && !source.backfillCompletedAt
            ? { backfillCompletedAt: new Date() }
            : {}),
        },
      });
      if (saved.count === 0) {
        leaseLost = true;
        break;
      }
      pages += 1;
      checkpoint = page.checkpoint;
      if (page.passCompleted) passCompleted = true;
      if (!page.hasMore) break;
    }
    more = !passCompleted && !leaseLost && companyHeld === 0;
  } catch (caught) {
    if (caught instanceof SyncDeadline) {
      more = true;
    } else if (
      caught instanceof SourceReadError &&
      caught.code === "deadline"
    ) {
      more = true;
    } else if (
      caught instanceof SourceReadError &&
      caught.code === "rate_limited"
    ) {
      // Nothing is skipped: the page is read again once the limit clears.
      more = true;
      rateLimited = true;
    } else {
      error = errorText(caught);
    }
  }

  const finishedAt = new Date();
  const status: "succeeded" | "partial" | "failed" = error
    ? "failed"
    : counts.failed > 0 || more || companyHeld > 0
      ? "partial"
      : "succeeded";
  const runNotes = [
    ...(rateLimited
      ? [
          "The provider rate-limited this sync; it picks up where it stopped in a minute.",
        ]
      : more
        ? [
            "Stopped at the time budget with more to read; it continues on the next sync.",
          ]
        : []),
    ...notices,
  ];
  await db.assistantSyncRun.update({
    where: { id: run.id },
    data: {
      status,
      finishedAt,
      ...counts,
      error:
        error ??
        (runNotes.length > 0 ? runNotes.join(" ").slice(0, 2000) : null),
    },
  });

  if (!revoked) {
    const recordCount = await db.assistantSourceRecord.count({
      where: { sourceId: source.id, deletedAt: null },
    });
    await refreshRecordStatuses({
      sourceId: source.id,
      instanceId: source.instanceId,
      limit: 20,
    }).catch(() => undefined);
    await db.assistantSource.updateMany({
      where: { id: source.id, syncLockedBy: token },
      data: {
        syncLockedAt: null,
        syncLockedBy: null,
        recordCount,
        ...(status === "succeeded"
          ? { lastSyncedAt: finishedAt, lastError: null, lastErrorAt: null }
          : error
            ? { lastError: error, lastErrorAt: finishedAt }
            : counts.failed > 0
              ? {
                  lastError: `${counts.failed} item(s) could not be indexed; they retry on the next sync.`,
                  lastErrorAt: finishedAt,
                }
              : companyHeld > 0
                ? {
                    lastError: `${companyHeld} item(s) didn't reach the company brain; they retry on the next sync.`,
                    lastErrorAt: finishedAt,
                  }
                : {}),
      },
    });
  }
  if (writer) await logCompanyShareRun(writer, counts.shared);

  return {
    status,
    runId: run.id,
    ...counts,
    more,
    pages,
    retryAfterMs: rateLimited ? RATE_LIMIT_BACKOFF_MS : null,
    error,
  };
}
