import "server-only";
import { db } from "~/server/clients/db";
import {
  hydraCollectionFor,
  isHydraConfigured,
} from "~/server/clients/hydradb";
import { canUseSources } from "~/server/knowledge/sources/access";
import { purgeCompanyCopies, sweepCompanyCopies } from "./company-share";
import { kindInfo, sourceKind } from "./kinds";
import { syncSourceChained } from "./continue";
import { processPendingDeletes } from "./sync-runner";

const MAX_SOURCES_PER_TICK = 50;
// Sources of people the company gate leaves out are never synced, so they
// stay oldest-first forever; scanning past them keeps them from taking every
// slot of the tick.
const MAX_SOURCES_SCANNED = 1_000;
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

type SweepSource = {
  kind: string;
  lastSyncedAt: Date | null;
  instance: { user: { email: string; emailVerified: boolean } };
};

// What a sweep syncs: sources due by their kind's cadence whose owner the
// company gate lets in. Checked every sweep, so turning the flag off or
// removing someone stops their syncs; their records are kept.
export function pickSweepSources<T extends SweepSource>(
  sources: readonly T[],
  now: Date,
): T[] {
  return sources
    .filter(
      (source) =>
        isSourceDue(source, now) && canUseSources(source.instance.user),
    )
    .slice(0, MAX_SOURCES_PER_TICK);
}

// Reconciliation from a sweep (the daily Vercel cron, the worker's hourly
// timer, or any caller with CRON_SECRET): every active source that is due by
// its kind's cadence, and whose owner passes the company gate, gets a
// bounded sync (oldest success first), then sources whose data is being
// removed get another purge attempt, and copies in the company brain that
// must go are removed (deletions run whatever the gate says). A removed
// source's row goes once neither its own collection nor the company brain
// holds anything of it. Never throws; each source records its own outcome.
// All of it lives in the site's HydraDB: without one, nothing is touched.
export async function syncDueAssistantSources(
  now: Date,
  startBy: number,
  hardDeadline: number,
): Promise<{ synced: number; purged: number }> {
  if (!isHydraConfigured()) return { synced: 0, purged: 0 };
  let synced = 0;
  let purged = 0;
  const active = pickSweepSources(
    await db.assistantSource.findMany({
      where: { status: "active" },
      select: {
        id: true,
        kind: true,
        lastSyncedAt: true,
        instance: {
          select: { user: { select: { email: true, emailVerified: true } } },
        },
      },
      orderBy: [{ lastSyncedAt: { sort: "asc", nulls: "first" } }],
      take: MAX_SOURCES_SCANNED,
    }),
    now,
  );
  for (const source of active) {
    if (Date.now() > startBy) break;
    try {
      // A run that stops mid-import hands on to the next one (continue.ts),
      // so a long backfill doesn't wait a day per slice.
      const outcome = await syncSourceChained({
        sourceId: source.id,
        trigger: "cron",
        deadlineAt: Math.min(Date.now() + PER_SOURCE_BUDGET_MS, hardDeadline),
        now,
      });
      if (outcome.status !== "skipped") synced += 1;
    } catch (error) {
      console.error(
        `[sources] cron sync failed source=${source.id}`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  const removing = await db.assistantSource.findMany({
    where: {
      status: { in: ["revoked", "disconnected"] },
      records: {
        some: {
          OR: [
            { deletePending: true, deletedAt: null },
            { companyHydraId: { not: null } },
          ],
        },
      },
    },
    select: { id: true, instanceId: true, status: true },
    take: MAX_SOURCES_PER_TICK,
  });
  for (const source of removing) {
    if (Date.now() > startBy) break;
    try {
      const deadlineAt = Math.min(Date.now() + 30_000, hardDeadline);
      const result = await processPendingDeletes({
        sourceId: source.id,
        collection: hydraCollectionFor(source.instanceId),
        deadlineAt,
      });
      const company = await purgeCompanyCopies({
        sourceId: source.id,
        everything: true,
        deadlineAt,
      });
      purged += result.deleted + company.removed;
      if (
        result.remaining === 0 &&
        company.remaining === 0 &&
        source.status === "disconnected"
      ) {
        await db.assistantSource.delete({ where: { id: source.id } });
      }
    } catch (error) {
      console.error(
        `[sources] purge failed source=${source.id}`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  if (Date.now() <= startBy) {
    purged += await sweepCompanyCopies(startBy, hardDeadline);
  }
  return { synced, purged };
}
