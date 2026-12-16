import "server-only";

import { after } from "next/server";
import { z } from "zod";
import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { categoriesByCompetitor } from "./categories";
import {
  HYDRA_MAX_DOCUMENT_BATCH,
  HYDRA_NO_RESULT_ERROR,
  hydraIngestTextDocumentBatch,
  hydraRadarCollection,
  isHydraConfigured,
  type HydraTextDocument,
} from "~/server/clients/hydradb";
import {
  actionDocument,
  ceoLeadDocument,
  companyDocument,
  competitorDocument,
  personDocument,
  RADAR_HYDRA_ENTITIES,
  repDocument,
  repEventDocument,
  scanDocument,
  signalDocument,
  type RadarHydraEntity,
  type RadarLookup,
} from "./hydra-documents";
import { errorMessage, hasTime, newToken, type Deadline } from "./runs";
import { getRadarSettings } from "./settings";

// Mirrors every radar_* row into the shared "radar" HydraDB collection
// (docs/competitor-radar.md 10), so the team's agents can search and graph
// the dataset: accounts, people, reps, signals with their post text, CEO
// leads, the actions the team took and every scan.
//
// Watermarks: one { at, id } cursor per entity in RadarSettings.
// hydraSyncCursors, over (updatedAt, id) - or (createdAt, id) for immutable
// rep events. A row changed after the cursor is re-ingested with its stable
// id, so HydraDB upserts it in place. Resumable and time-budgeted like every
// Radar step; a lease on the settings row keeps overlapping ticks and the
// after() syncs that mutations request from running at once.

const SINGLETON_ID = "singleton";
const LEASE_MS = 10 * 60_000;
const MUTATION_SYNC_BUDGET_MS = 20_000;

const cursorSchema = z.object({ at: z.string(), id: z.string() });
const cursorsSchema = z.record(z.string(), cursorSchema);
type Cursor = z.infer<typeof cursorSchema>;
type Cursors = Partial<Record<RadarHydraEntity, Cursor>>;

export function parseCursors(json: Prisma.JsonValue): Cursors {
  const parsed = cursorsSchema.safeParse(json);
  if (!parsed.success) return {};
  const out: Cursors = {};
  for (const entity of RADAR_HYDRA_ENTITIES) {
    const c = parsed.data[entity];
    if (c) out[entity] = c;
  }
  return out;
}

export type RadarHydraSyncReport = {
  ingested: number;
  rejected: number;
  // Rows left behind (out of time, or HydraDB didn't confirm a batch).
  remaining: boolean;
  skipped: "not_configured" | "locked" | null;
  error: string | null;
};

type Batch = {
  // In cursor order: each row's watermark plus the document to ingest.
  items: Array<{ cursor: Cursor; source: HydraTextDocument }>;
};

function after_(cursor: Cursor | undefined, field: "updatedAt" | "createdAt") {
  if (!cursor) return {};
  const at = new Date(cursor.at);
  return {
    OR: [{ [field]: { gt: at } }, { [field]: at, id: { gt: cursor.id } }],
  };
}

const order = (field: "updatedAt" | "createdAt") => [
  { [field]: "asc" as const },
  { id: "asc" as const },
];

function uniq(ids: Array<string | null | undefined>): string[] {
  return [...new Set(ids.filter((id): id is string => !!id))];
}

async function lookupFor(ids: {
  competitors?: Array<string | null | undefined>;
  reps?: Array<string | null | undefined>;
  companies?: Array<string | null | undefined>;
  persons?: Array<string | null | undefined>;
}): Promise<RadarLookup> {
  const [competitors, reps, companies, persons] = await Promise.all([
    ids.competitors?.length
      ? db.radarCompetitor.findMany({
          where: { id: { in: uniq(ids.competitors) } },
          select: { id: true, name: true },
        })
      : [],
    ids.reps?.length
      ? db.radarRep.findMany({
          where: { id: { in: uniq(ids.reps) } },
          select: { id: true, name: true },
        })
      : [],
    ids.companies?.length
      ? db.radarCompany.findMany({
          where: { id: { in: uniq(ids.companies) } },
          select: { id: true, name: true },
        })
      : [],
    ids.persons?.length
      ? db.radarPerson.findMany({
          where: { id: { in: uniq(ids.persons) } },
          select: { id: true, name: true },
        })
      : [],
  ]);
  const map = (rows: Array<{ id: string; name: string | null }>) => {
    const m = new Map(rows.map((r) => [r.id, r.name]));
    return (id: string | null | undefined) =>
      id ? (m.get(id) ?? null) : null;
  };
  return {
    competitorName: map(competitors),
    repName: map(reps),
    companyName: map(companies),
    personName: map(persons),
  };
}

const take = HYDRA_MAX_DOCUMENT_BATCH;

async function loadBatch(
  entity: RadarHydraEntity,
  cursor: Cursor | undefined,
): Promise<Batch> {
  switch (entity) {
    case "competitor": {
      const rows = await db.radarCompetitor.findMany({
        where: after_(cursor, "updatedAt"),
        orderBy: order("updatedAt"),
        take,
        select: {
          id: true,
          name: true,
          slug: true,
          linkedinUrl: true,
          aliases: true,
          active: true,
          notes: true,
          updatedAt: true,
        },
      });
      const categories = await categoriesByCompetitor(rows.map((r) => r.id));
      return {
        items: rows.map((r) => ({
          cursor: { at: r.updatedAt.toISOString(), id: r.id },
          source: competitorDocument(
            r,
            (categories.get(r.id) ?? []).map((c) => c.label),
          ),
        })),
      };
    }
    case "company": {
      const rows = await db.radarCompany.findMany({
        where: after_(cursor, "updatedAt"),
        orderBy: order("updatedAt"),
        take,
        select: {
          id: true,
          name: true,
          linkedinUrl: true,
          domain: true,
          excludedAs: true,
          competitorId: true,
          icpFit: true,
          icpFitSource: true,
          tier: true,
          previousTier: true,
          tierReason: true,
          tierChangedAt: true,
          competitors30d: true,
          people30d: true,
          signals30d: true,
          icpBuyers30d: true,
          hasIcpBuyer: true,
          firstSignalAt: true,
          lastSignalAt: true,
          triageStatus: true,
          snoozedUntil: true,
          ownerEmail: true,
          markedAs: true,
          markedAt: true,
          markedByEmail: true,
          markNote: true,
          updatedAt: true,
        },
      });
      return {
        items: rows.map((r) => ({
          cursor: { at: r.updatedAt.toISOString(), id: r.id },
          source: companyDocument(r),
        })),
      };
    }
    case "person": {
      const rows = await db.radarPerson.findMany({
        where: after_(cursor, "updatedAt"),
        orderBy: order("updatedAt"),
        take,
        select: {
          id: true,
          name: true,
          headline: true,
          title: true,
          companyId: true,
          companyName: true,
          location: true,
          linkedinUrl: true,
          pastCompanies: true,
          isUsLocation: true,
          isTechnical: true,
          personaReason: true,
          isIcpBuyer: true,
          icpLevel: true,
          updatedAt: true,
        },
      });
      const lookup = await lookupFor({ companies: rows.map((r) => r.companyId) });
      return {
        items: rows.map((r) => ({
          cursor: { at: r.updatedAt.toISOString(), id: r.id },
          source: personDocument(r, lookup),
        })),
      };
    }
    case "rep": {
      const rows = await db.radarRep.findMany({
        where: after_(cursor, "updatedAt"),
        orderBy: order("updatedAt"),
        take,
        select: {
          id: true,
          competitorId: true,
          linkedinUrl: true,
          name: true,
          title: true,
          role: true,
          isCeo: true,
          status: true,
          statusChangedAt: true,
          pinned: true,
          location: true,
          firstSeenAt: true,
          departedAt: true,
          departedToCompany: true,
          lastSignalAt: true,
          addedByEmail: true,
          updatedAt: true,
        },
      });
      const lookup = await lookupFor({
        competitors: rows.map((r) => r.competitorId),
      });
      return {
        items: rows.map((r) => ({
          cursor: { at: r.updatedAt.toISOString(), id: r.id },
          source: repDocument(r, lookup),
        })),
      };
    }
    case "rep_event": {
      const rows = await db.radarRepEvent.findMany({
        where: after_(cursor, "createdAt"),
        orderBy: order("createdAt"),
        take,
        select: {
          id: true,
          repId: true,
          competitorId: true,
          type: true,
          fromValue: true,
          toValue: true,
          at: true,
          source: true,
          actorEmail: true,
          createdAt: true,
        },
      });
      const lookup = await lookupFor({
        reps: rows.map((r) => r.repId),
        competitors: rows.map((r) => r.competitorId),
      });
      return {
        items: rows.map((r) => ({
          cursor: { at: r.createdAt.toISOString(), id: r.id },
          source: repEventDocument(r, lookup),
        })),
      };
    }
    case "signal": {
      const rows = await db.radarSignal.findMany({
        where: after_(cursor, "updatedAt"),
        orderBy: order("updatedAt"),
        take,
        select: {
          id: true,
          repId: true,
          competitorId: true,
          kind: true,
          reactionType: true,
          reactionTarget: true,
          repIsCeo: true,
          postUrl: true,
          postText: true,
          commentText: true,
          postedAt: true,
          actedAt: true,
          isBaseline: true,
          authorType: true,
          authorPersonId: true,
          authorName: true,
          authorHeadline: true,
          companyId: true,
          status: true,
          excludedReason: true,
          qualityVerdict: true,
          qualityReason: true,
          qualityStrength: true,
          updatedAt: true,
        },
      });
      const lookup = await lookupFor({
        reps: rows.map((r) => r.repId),
        competitors: rows.map((r) => r.competitorId),
        companies: rows.map((r) => r.companyId),
        persons: rows.map((r) => r.authorPersonId),
      });
      return {
        items: rows.map((r) => ({
          cursor: { at: r.updatedAt.toISOString(), id: r.id },
          source: signalDocument(r, lookup),
        })),
      };
    }
    case "ceo_lead": {
      const rows = await db.radarCeoLead.findMany({
        where: after_(cursor, "updatedAt"),
        orderBy: order("updatedAt"),
        take,
        select: {
          id: true,
          competitorId: true,
          companyId: true,
          ceoRepId: true,
          ceoActedAt: true,
          status: true,
          statusChangedAt: true,
          firstSeenAt: true,
          expiresAt: true,
          digAttempts: true,
          digSkipReason: true,
          repsChecked: true,
          corroboratingSignalIds: true,
          corroboratedAt: true,
          tierReason: true,
          updatedAt: true,
        },
      });
      const lookup = await lookupFor({
        competitors: rows.map((r) => r.competitorId),
        companies: rows.map((r) => r.companyId),
        reps: rows.map((r) => r.ceoRepId),
      });
      return {
        items: rows.map((r) => ({
          cursor: { at: r.updatedAt.toISOString(), id: r.id },
          source: ceoLeadDocument(r, lookup),
        })),
      };
    }
    case "action": {
      const rows = await db.radarAction.findMany({
        where: after_(cursor, "updatedAt"),
        orderBy: order("updatedAt"),
        take,
        select: {
          id: true,
          companyId: true,
          personId: true,
          kind: true,
          status: true,
          payload: true,
          summary: true,
          actorEmail: true,
          createdAt: true,
          sentAt: true,
          error: true,
          updatedAt: true,
        },
      });
      const lookup = await lookupFor({
        companies: rows.map((r) => r.companyId),
        persons: rows.map((r) => r.personId),
      });
      return {
        items: rows.map((r) => ({
          cursor: { at: r.updatedAt.toISOString(), id: r.id },
          source: actionDocument(r, lookup),
        })),
      };
    }
    case "scan": {
      const rows = await db.radarScan.findMany({
        where: after_(cursor, "updatedAt"),
        orderBy: order("updatedAt"),
        take,
        select: {
          id: true,
          kind: true,
          trigger: true,
          status: true,
          requestedBy: true,
          startedAt: true,
          completedAt: true,
          repsPlanned: true,
          itemsFetched: true,
          signalsInserted: true,
          signalsReady: true,
          signalsExcluded: true,
          signalsPublished: true,
          escalations: true,
          repsJoined: true,
          repsDeparted: true,
          repsOutOfScope: true,
          digsStarted: true,
          costUsd: true,
          error: true,
          updatedAt: true,
        },
      });
      return {
        items: rows.map((r) => ({
          cursor: { at: r.updatedAt.toISOString(), id: r.id },
          source: scanDocument(r),
        })),
      };
    }
  }
}

async function claimLease(now: Date): Promise<string | null> {
  await getRadarSettings();
  const token = newToken("hsy_");
  const claimed = await db.radarSettings.updateMany({
    where: {
      id: SINGLETON_ID,
      OR: [
        { hydraSyncLockedAt: null },
        { hydraSyncLockedAt: { lt: new Date(now.getTime() - LEASE_MS) } },
      ],
    },
    data: { hydraSyncLockedAt: now, hydraSyncLockedBy: token },
  });
  return claimed.count === 1 ? token : null;
}

// Saves progress under the lease; false when the lease was lost (another
// pass took over), in which case this pass must stop writing.
async function saveCursors(token: string, cursors: Cursors): Promise<boolean> {
  const res = await db.radarSettings.updateMany({
    where: { id: SINGLETON_ID, hydraSyncLockedBy: token },
    data: { hydraSyncCursors: cursors, hydraSyncLockedAt: new Date() },
  });
  return res.count === 1;
}

async function releaseLease(
  token: string,
  outcome: { complete: boolean; error: string | null; now: Date },
): Promise<void> {
  await db.radarSettings.updateMany({
    where: { id: SINGLETON_ID, hydraSyncLockedBy: token },
    data: {
      hydraSyncLockedAt: null,
      hydraSyncLockedBy: null,
      ...(outcome.complete ? { hydraSyncedAt: outcome.now } : {}),
      ...(outcome.error
        ? {
            hydraSyncError: outcome.error.slice(0, 500),
            hydraSyncErrorAt: outcome.now,
          }
        : outcome.complete
          ? { hydraSyncError: null, hydraSyncErrorAt: null }
          : {}),
    },
  });
}

export async function syncRadarToHydra(
  o: Deadline & { now?: Date },
): Promise<RadarHydraSyncReport> {
  const report: RadarHydraSyncReport = {
    ingested: 0,
    rejected: 0,
    remaining: false,
    skipped: null,
    error: null,
  };
  if (!isHydraConfigured()) {
    report.skipped = "not_configured";
    return report;
  }
  const now = o.now ?? new Date();
  const token = await claimLease(now);
  if (!token) {
    report.skipped = "locked";
    return report;
  }

  const settings = await getRadarSettings();
  const cursors = parseCursors(settings.hydraSyncCursors);
  const collection = hydraRadarCollection();
  let complete = true;
  try {
    for (const entity of RADAR_HYDRA_ENTITIES) {
      for (;;) {
        if (!hasTime(o)) {
          complete = false;
          break;
        }
        const batch = await loadBatch(entity, cursors[entity]);
        if (batch.items.length === 0) break;

        const outcomes = await hydraIngestTextDocumentBatch({
          collection,
          sources: batch.items.map((i) => i.source),
        });
        const rejected = outcomes.filter(
          (o) => o.status === "failed" && o.error !== HYDRA_NO_RESULT_ERROR,
        );
        const unacknowledged = outcomes.filter(
          (o) => o.status === "failed" && o.error === HYDRA_NO_RESULT_ERROR,
        );
        report.ingested += outcomes.length - rejected.length - unacknowledged.length;
        report.rejected += rejected.length;
        if (rejected.length > 0) {
          const first = rejected[0]!;
          console.error(
            `[radar/hydra] ${rejected.length} ${entity} row(s) rejected by HydraDB (first: ${first.id}: ${first.error ?? "error"})`,
          );
        }

        // Advance only up to the first item HydraDB said nothing about:
        // everything from there on is retried next pass. A rejected item is
        // logged and skipped - resending the same row cannot fix it.
        const pending = new Set(unacknowledged.map((o) => o.id));
        const stopAt = batch.items.findIndex((i) => pending.has(i.source.id));
        const advanced = stopAt === -1 ? batch.items : batch.items.slice(0, stopAt);
        const last = advanced[advanced.length - 1];
        if (!last) {
          report.error = `Shared memory did not confirm any ${entity} row`;
          complete = false;
          break;
        }
        cursors[entity] = last.cursor;
        if (!(await saveCursors(token, cursors))) {
          report.error = "sync lease lost";
          return report;
        }
        if (stopAt !== -1) {
          report.error = `Shared memory did not confirm ${pending.size} ${entity} row(s)`;
          complete = false;
          break;
        }
        if (batch.items.length < take) break;
      }
      if (!complete) break;
    }
  } catch (error) {
    complete = false;
    report.error = errorMessage(error instanceof Error ? error : null);
    console.error(`[radar/hydra] sync failed: ${report.error}`);
  } finally {
    report.remaining = !complete;
    await releaseLease(token, { complete, error: report.error, now });
  }
  return report;
}

// A Radar write the user just made (a note, a draft, an approval, triage)
// should be searchable right away rather than after the next scan: run a
// short sync after the response. Best effort - the tick catches up anyway.
export function scheduleRadarHydraSync(): void {
  if (!isHydraConfigured()) return;
  const run = () =>
    syncRadarToHydra({
      deadlineAt: Date.now() + MUTATION_SYNC_BUDGET_MS,
    }).catch((error: Error) => {
      console.error(`[radar/hydra] scheduled sync failed: ${error.message}`);
    });
  try {
    after(run);
  } catch {
    // Outside a request scope (tests, scripts): run detached.
    void run();
  }
}
