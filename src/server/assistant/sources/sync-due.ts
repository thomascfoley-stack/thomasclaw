import "server-only";
import { db } from "~/server/clients/db";
import { hydraCollectionFor } from "~/server/clients/hydradb";
import { kindInfo, sourceKind } from "./kinds";
import { processPendingDeletes, syncSource } from "./sync-runner";

const MAX_SOURCES_PER_TICK = 50;
const PER_SOURCE_BUDGET_MS = 90_000;

// Due now: never synced, or last synced longer ago than its kind's cadence.
// A source of an unknown kind is left for the UI to show, never synced.
export function isSourceDue(
  source: { kind: string; lastSyncedAt: Date | null },
  now: Date,
): boolean {
  const kind = sourceKind.safeParse(source.kind);
  if (!kind.success) return false;
  if (!source.lastSyncedAt) return true;
  const everyMs = kindInfo(kind.data).syncEveryMin * 60_000;
  return now.getTime() - source.lastSyncedAt.getTime() >= everyMs;
}

// Reconciliation from a sweep (the daily Vercel cron, the worker's hourly
// timer, or any caller with CRON_SECRET): every active source that is due by
// its kind's cadence gets a bounded sync (oldest success first), then sources
// whose data is being removed get another purge attempt. Never throws; each
// source records its own outcome.
export async function syncDueAssistantSources(
  now: Date,
  startBy: number,
  hardDeadline: number,
): Promise<{ synced: number; purged: number }> {
  let synced = 0;
  let purged = 0;
  const active = (
    await db.assistantSource.findMany({
      where: { status: "active" },
      select: { id: true, kind: true, lastSyncedAt: true },
      orderBy: [{ lastSyncedAt: { sort: "asc", nulls: "first" } }],
      take: MAX_SOURCES_PER_TICK,
    })
  ).filter((source) => isSourceDue(source, now));
  for (const source of active) {
    if (Date.now() > startBy) break;
    try {
      const outcome = await syncSource({
        sourceId: source.id,
        trigger: "cron",
        deadlineAt: Math.min(Date.now() + PER_SOURCE_BUDGET_MS, hardDeadline),
        now,
      });
      if (outcome.status !== "skipped") synced += 1;
    } catch (error) {
      console.error(
        `[assistant-sources] cron sync failed source=${source.id}`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  const removing = await db.assistantSource.findMany({
    where: {
      status: { in: ["revoked", "disconnected"] },
      records: { some: { deletePending: true, deletedAt: null } },
    },
    select: { id: true, instanceId: true, status: true },
    take: MAX_SOURCES_PER_TICK,
  });
  for (const source of removing) {
    if (Date.now() > startBy) break;
    try {
      const result = await processPendingDeletes({
        sourceId: source.id,
        collection: hydraCollectionFor(source.instanceId),
        deadlineAt: Math.min(Date.now() + 30_000, hardDeadline),
      });
      purged += result.deleted;
      if (result.remaining === 0 && source.status === "disconnected") {
        await db.assistantSource.delete({ where: { id: source.id } });
      }
    } catch (error) {
      console.error(
        `[assistant-sources] purge failed source=${source.id}`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  return { synced, purged };
}
