import "server-only";
import { db } from "~/server/clients/db";
import {
  HYDRA_NO_RESULT_ERROR,
  hydraIngestAppKnowledgeBatch,
  type HydraKnowledgeWriteResult,
} from "~/server/clients/hydradb";
import { isCompanyMember } from "~/server/company/access";
import {
  findSpaceMembership,
  spaceCollection,
} from "~/server/office/spaces/access";
import {
  companyBrainForRemoval,
  ensureCompanyMembershipForUserId,
} from "~/server/office/spaces/company";
import { renderSourceRecordDocument } from "~/server/office/spaces/documents";
import {
  forgetSpaceItems,
  recordSpaceItem,
} from "~/server/office/spaces/items";
import { firstName, logSpaceEvent } from "~/server/office/spaces/log";
import type { SourceItem } from "./adapters/types";
import { sourceAppItem } from "./app-item";
import { kindInfo, sourceKind, type SourceKind } from "./kinds";
import { hasTime, strictDeleteRows } from "./removal";

// "Share with the company brain" for one connected source (docs/bot-office.md,
// Company brain). An employee's opt-in makes every record of the source flow
// into the company space's collection as well as their own memory: a second
// upsert under an id derived from the record's asrc_ id, with the space's
// provenance header (who shared it, from which source), an office_space_item
// row, and companyHydraId/companyHash on the record (ids and hashes only).
// The personal write always lands first and never waits on this one.
//
// A copy must go whenever its record is deleted or pending deletion, the
// switch is off, or the owner is no longer an employee (the switch then
// turns itself off). Nothing else marks a copy for removal, so that rule
// can't drift from the state. Removals are strict deletes, like the
// personal ones, and a copy leaves the ledger only once HydraDB confirmed it
// gone, so a source row is deleted only when nothing of it is left there.

const COMPANY_BATCH = 10;
const PURGE_BATCH = 50;
const MAX_SWEEP_SOURCES = 100;
const SWEEP_SOURCE_BUDGET_MS = 30_000;

export type CompanyBrain = { spaceId: string; collection: string };

export type CompanyWriter = CompanyBrain & {
  spaceName: string;
  userId: string;
  owner: { name: string; email: string };
  source: { kind: SourceKind; label: string };
};

// A record of the page the company brain hasn't settled for this content.
export type CompanyCandidate = {
  item: SourceItem;
  hash: string;
  hydraId: string;
};

export type CompanyPageResult = {
  // Copies HydraDB took.
  shared: number;
  // Items HydraDB refused outright: settled for this content (their own copy
  // stays), tried again only when they change.
  rejected: number;
  // Copies that didn't land, or weren't tried before the deadline. The
  // caller must not advance the checkpoint past them.
  unconfirmed: number;
  outOfTime: boolean;
  error: string | null;
};

export function isCompanyShareable(kind: string): boolean {
  const parsed = sourceKind.safeParse(kind);
  return parsed.success && kindInfo(parsed.data).companyShare !== null;
}

function labelOf(kind: string): string {
  const parsed = sourceKind.safeParse(kind);
  return parsed.success ? kindInfo(parsed.data).label : kind;
}

// The switch turns itself off when its owner is no longer an employee or the
// source can no longer share; turning it back on is their choice again and
// starts a fresh copy.
export async function stopSharingSource(params: {
  sourceId: string;
  userId: string;
  kind: string;
  reason: string;
}): Promise<void> {
  const off = await db.assistantSource.updateMany({
    where: { id: params.sourceId, shareWithCompany: true },
    data: { shareWithCompany: false },
  });
  if (off.count === 0) return;
  const brain = await companyBrainForRemoval();
  if (!brain) return;
  const user = await db.user.findUnique({
    where: { id: params.userId },
    select: { name: true },
  });
  await logSpaceEvent(brain.spaceId, {
    userId: params.userId,
    kind: "sharing_off",
    label: `${firstName(user?.name)}'s ${labelOf(params.kind)} stopped flowing in: ${params.reason}`,
  });
}

// Who may write this source into the company brain right now: the switch is
// on, the kind can be shared, and the owner is still an employee (looked up
// on every sync, like every space read). Anything else turns the switch off.
export async function companyWriterFor(source: {
  id: string;
  kind: string;
  shareWithCompany: boolean;
  userId: string;
}): Promise<CompanyWriter | null> {
  if (!source.shareWithCompany) return null;
  const kind = sourceKind.safeParse(source.kind);
  if (!kind.success || kindInfo(kind.data).companyShare === null) {
    await stopSharingSource({
      sourceId: source.id,
      userId: source.userId,
      kind: source.kind,
      reason: "this kind of source stays private",
    });
    return null;
  }
  const spaceId = await ensureCompanyMembershipForUserId(source.userId);
  const membership = spaceId
    ? await findSpaceMembership(source.userId, spaceId)
    : null;
  if (!membership) {
    await stopSharingSource({
      sourceId: source.id,
      userId: source.userId,
      kind: source.kind,
      reason: "its owner is no longer a company account",
    });
    return null;
  }
  const user = await db.user.findUnique({
    where: { id: source.userId },
    select: { name: true, email: true },
  });
  return {
    spaceId: membership.space.id,
    spaceName: membership.space.name,
    collection: spaceCollection(membership),
    userId: source.userId,
    owner: { name: firstName(user?.name), email: user?.email ?? "" },
    source: { kind: kind.data, label: kindInfo(kind.data).label },
  };
}

// Copy a page's unsettled records into the company brain. Their personal
// records are already written; nothing here touches those fields. A copy
// HydraDB didn't confirm (the request failed, or it returned nothing for the
// item) is left unsettled so the page is read again; one it refused is
// settled, matching how a refused personal write is recorded and moved past.
export async function shareCompanyPage(params: {
  sourceId: string;
  writer: CompanyWriter;
  candidates: readonly CompanyCandidate[];
  deadlineAt: number;
  now: Date;
}): Promise<CompanyPageResult> {
  const { writer } = params;
  const result: CompanyPageResult = {
    shared: 0,
    rejected: 0,
    unconfirmed: 0,
    outOfTime: false,
    error: null,
  };
  for (
    let offset = 0;
    offset < params.candidates.length;
    offset += COMPANY_BATCH
  ) {
    if (!hasTime(params.deadlineAt)) {
      result.outOfTime = true;
      result.unconfirmed += params.candidates.length - offset;
      break;
    }
    const batch = params.candidates.slice(offset, offset + COMPANY_BATCH);
    const docs = batch.map(({ item, hydraId }) =>
      renderSourceRecordDocument({
        recordHydraId: hydraId,
        item,
        provenance: {
          spaceId: writer.spaceId,
          spaceName: writer.spaceName,
          owner: writer.owner,
          company: true,
          source: writer.source,
          at: params.now,
        },
      }),
    );
    let results: HydraKnowledgeWriteResult[];
    try {
      results = await hydraIngestAppKnowledgeBatch({
        collection: writer.collection,
        // The copy is still a connector's record: same class and provider
        // as the owner's own, with the provenance header in its body. Its
        // external id is the owner's record id, so two employees' copies of
        // one thread stay two records.
        items: docs.map((doc, index) =>
          sourceAppItem({
            id: doc.id,
            kind: writer.source.kind,
            externalId: batch[index]!.hydraId,
            title: doc.title,
            text: doc.text,
            url: doc.url,
            timestamp: doc.timestamp,
            additionalMetadata: {
              ...doc.additionalMetadata,
              doc_type: doc.type,
            },
          }),
        ),
      });
    } catch (error) {
      // The rest would most likely fail the same way; they wait for the
      // page to be read again.
      result.error =
        error instanceof Error ? error.message.slice(0, 500) : "Unknown error";
      result.unconfirmed += params.candidates.length - offset;
      break;
    }
    for (const [index, entry] of batch.entries()) {
      const doc = docs[index]!;
      const outcome =
        results.find((row) => row.id === doc.id) ?? results[index];
      const where = {
        sourceId: params.sourceId,
        externalId: entry.item.externalId,
      };
      if (!outcome || outcome.error === HYDRA_NO_RESULT_ERROR) {
        result.unconfirmed += 1;
        result.error ??= HYDRA_NO_RESULT_ERROR;
      } else if (outcome.status === "failed") {
        console.error(
          `[sources] company brain refused ${doc.id} source=${params.sourceId}: ${outcome.error ?? "unknown error"}`,
        );
        await db.assistantSourceRecord.updateMany({
          where,
          data: { companyHash: entry.hash },
        });
        result.rejected += 1;
      } else {
        await db.assistantSourceRecord.updateMany({
          where,
          data: { companyHydraId: doc.id, companyHash: entry.hash },
        });
        await recordSpaceItem({
          spaceId: writer.spaceId,
          hydraId: doc.id,
          kind: "source_record",
          userId: writer.userId,
          label: entry.item.title,
        });
        result.shared += 1;
      }
    }
  }
  return result;
}

// Strict deletes of the copies that must go: every copy of the source when
// `everything` (switch off, owner gone, source revoked or removed), else the
// copies of records that are deleted or pending deletion. Without a `brain`
// the company brain is looked up (companyBrainForRemoval) once there is
// something to remove; with none left (its space is gone), nothing can read
// the copies any more, so the ledger just forgets them.
export async function purgeCompanyCopies(params: {
  sourceId: string;
  brain?: CompanyBrain;
  everything: boolean;
  deadlineAt: number;
}): Promise<{ removed: number; remaining: number; error: string | null }> {
  const where = {
    sourceId: params.sourceId,
    companyHydraId: { not: null },
    ...(params.everything
      ? {}
      : { OR: [{ deletePending: true }, { deletedAt: { not: null } }] }),
  };
  let removed = 0;
  let error: string | null = null;
  let drained = false;
  let brain: CompanyBrain | null | undefined = params.brain;
  while (hasTime(params.deadlineAt)) {
    const rows = await db.assistantSourceRecord.findMany({
      where,
      select: { id: true, companyHydraId: true },
      orderBy: { updatedAt: "asc" },
      take: PURGE_BATCH,
    });
    const targets = rows.flatMap((row) =>
      row.companyHydraId ? [{ id: row.id, hydraId: row.companyHydraId }] : [],
    );
    if (targets.length === 0) {
      drained = true;
      break;
    }
    if (brain === undefined) brain = await companyBrainForRemoval();
    const settled = brain
      ? await strictDeleteRows({
          collection: brain.collection,
          rows: targets,
          deadlineAt: params.deadlineAt,
        })
      : { confirmed: targets.map((row) => row.id), error: null };
    if (settled.confirmed.length > 0) {
      const gone = new Set(settled.confirmed);
      await db.assistantSourceRecord.updateMany({
        where: { id: { in: settled.confirmed } },
        data: { companyHydraId: null, companyHash: null },
      });
      if (brain) {
        await forgetSpaceItems(
          brain.spaceId,
          targets.filter((row) => gone.has(row.id)).map((row) => row.hydraId),
        );
      }
      removed += settled.confirmed.length;
    }
    error = settled.error;
    if (error || settled.confirmed.length < targets.length) break;
  }
  const remaining = drained
    ? 0
    : await db.assistantSourceRecord.count({ where });
  return { removed, remaining, error };
}

export async function logCompanyShareRun(
  writer: CompanyWriter,
  shared: number,
): Promise<void> {
  if (shared === 0) return;
  await logSpaceEvent(writer.spaceId, {
    userId: writer.userId,
    kind: "shared",
    label: `${writer.owner.name}'s ${writer.source.label} added ${shared} ${shared === 1 ? "item" : "items"}`,
  });
}

// From every sweep, whatever the company gate says (removals always run):
// turn sharing off where the owner is no longer an employee, then remove the
// copies that must go from active and paused sources, including the ones no
// sync reaches (paused, or gated out). Revoked and removed sources are the
// purge loop's (sync-due.ts). Never throws.
export async function sweepCompanyCopies(
  startBy: number,
  hardDeadline: number,
): Promise<number> {
  let removed = 0;
  try {
    const rows = await db.assistantSource.findMany({
      where: {
        status: { in: ["active", "paused"] },
        OR: [
          { shareWithCompany: true },
          { records: { some: { companyHydraId: { not: null } } } },
        ],
      },
      select: {
        id: true,
        kind: true,
        shareWithCompany: true,
        instance: {
          select: {
            userId: true,
            user: { select: { email: true, emailVerified: true } },
          },
        },
      },
      orderBy: { updatedAt: "asc" },
      take: MAX_SWEEP_SOURCES,
    });
    for (const row of rows) {
      if (Date.now() > startBy) break;
      try {
        let shared = row.shareWithCompany;
        if (shared && !isCompanyMember(row.instance.user)) {
          await stopSharingSource({
            sourceId: row.id,
            userId: row.instance.userId,
            kind: row.kind,
            reason: "its owner is no longer a company account",
          });
          shared = false;
        } else if (shared && !isCompanyShareable(row.kind)) {
          await stopSharingSource({
            sourceId: row.id,
            userId: row.instance.userId,
            kind: row.kind,
            reason: "this kind of source stays private",
          });
          shared = false;
        }
        const result = await purgeCompanyCopies({
          sourceId: row.id,
          everything: !shared,
          deadlineAt: Math.min(
            Date.now() + SWEEP_SOURCE_BUDGET_MS,
            hardDeadline,
          ),
        });
        removed += result.removed;
      } catch (error) {
        console.error(
          `[sources] company copy sweep failed source=${row.id}`,
          error instanceof Error ? error.message : error,
        );
      }
    }
  } catch (error) {
    console.error(
      "[sources] company copy sweep failed",
      error instanceof Error ? error.message : error,
    );
  }
  return removed;
}

// Account deletion: take every copy an instance's sources put in the company
// brain out before its ledger cascades away. Best-effort, like the rest of
// the HydraDB purge; returns how many copies HydraDB still holds.
export async function purgeInstanceCompanyCopies(
  instanceId: string,
  deadlineAt: number,
): Promise<number> {
  const sources = await db.assistantSource.findMany({
    where: {
      instanceId,
      records: { some: { companyHydraId: { not: null } } },
    },
    select: { id: true },
  });
  if (sources.length === 0) return 0;
  await db.assistantSource.updateMany({
    where: { instanceId, shareWithCompany: true },
    data: { shareWithCompany: false },
  });
  let remaining = 0;
  for (const source of sources) {
    const result = await purgeCompanyCopies({
      sourceId: source.id,
      everything: true,
      deadlineAt,
    });
    remaining += result.remaining;
  }
  return remaining;
}
