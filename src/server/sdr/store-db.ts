import "server-only";

import { Prisma, type SdrLedger } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import type { LaneDay, LedgerRow, SdrStore } from "./store";
import {
  SDR_LANES,
  SDR_LEDGER_KINDS,
  SDR_LEDGER_STATUSES,
  SDR_STAGES,
  type SdrLaneId,
  type SdrLedgerKind,
  type SdrLedgerStatus,
  type SdrStage,
} from "./types";

// The Postgres side of SdrStore (sdr_ledger, sdr_run, sdr_lane).

function asLane(v: string): SdrLaneId {
  return (SDR_LANES as readonly string[]).includes(v) ? (v as SdrLaneId) : "email_outbound";
}
function asKind(v: string): SdrLedgerKind {
  return (SDR_LEDGER_KINDS as readonly string[]).includes(v) ? (v as SdrLedgerKind) : "note";
}
function asStatus(v: string): SdrLedgerStatus {
  return (SDR_LEDGER_STATUSES as readonly string[]).includes(v)
    ? (v as SdrLedgerStatus)
    : "unknown";
}
function asStage(v: string | null): SdrStage | null {
  return v && (SDR_STAGES as readonly string[]).includes(v) ? (v as SdrStage) : null;
}

function toRow(r: SdrLedger): LedgerRow {
  return {
    key: r.key,
    kind: asKind(r.kind),
    lane: asLane(r.lane),
    runId: r.runId,
    status: asStatus(r.status),
    ptDate: r.ptDate,
    contactId: r.contactId,
    accountId: r.accountId,
    campaignId: r.campaignId,
    sequenceId: r.sequenceId,
    issueId: r.issueId,
    stage: asStage(r.stage),
    reasonCode: r.reasonCode,
    createdAt: r.createdAt,
  };
}

function isUniqueViolation(error: Error | null): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
  );
}

export const dbStore: SdrStore = {
  async claim(row) {
    try {
      await db.sdrLedger.create({
        data: {
          key: row.key,
          kind: row.kind,
          lane: row.lane,
          runId: row.runId,
          ptDate: row.ptDate,
          status: row.status ?? "pending",
          contactId: row.contactId ?? null,
          accountId: row.accountId ?? null,
          campaignId: row.campaignId ?? null,
          sequenceId: row.sequenceId ?? null,
          issueId: row.issueId ?? null,
          stage: row.stage ?? null,
          reasonCode: row.reasonCode ?? null,
        },
      });
      return true;
    } catch (error) {
      if (!isUniqueViolation(error instanceof Error ? error : null)) throw error;
    }
    // A row that definitely failed may be taken again, by exactly one run.
    const retaken = await db.sdrLedger.updateMany({
      where: { key: row.key, status: "failed" },
      data: {
        status: row.status ?? "pending",
        runId: row.runId,
        ptDate: row.ptDate,
        reasonCode: row.reasonCode ?? null,
      },
    });
    return retaken.count === 1;
  },

  async update(key, patch) {
    await db.sdrLedger.updateMany({ where: { key }, data: patch });
  },

  async countEnrolments(lane, ptDate) {
    return db.sdrLedger.count({
      where: { kind: "enrol", lane, ptDate, status: { not: "failed" } },
    });
  },

  async enrolledContactIds(campaignId, contactIds) {
    if (contactIds.length === 0) return new Set();
    const rows = await db.sdrLedger.findMany({
      where: {
        kind: "enrol",
        campaignId,
        contactId: { in: [...contactIds] },
        status: { not: "failed" },
      },
      select: { contactId: true },
    });
    return new Set(rows.map((r) => r.contactId ?? "").filter(Boolean));
  },

  async enrolledIssueIds(lane) {
    const rows = await db.sdrLedger.findMany({
      where: {
        kind: "enrol",
        lane,
        issueId: { not: null },
        status: { notIn: ["failed", "excluded"] },
      },
      select: { issueId: true },
    });
    return new Set(rows.map((r) => r.issueId ?? "").filter(Boolean));
  },

  async optedOutContactIds(contactIds) {
    if (contactIds.length === 0) return new Set();
    const rows = await db.sdrLedger.findMany({
      where: { kind: "opt_out", contactId: { in: [...contactIds] } },
      select: { contactId: true },
    });
    return new Set(rows.map((r) => r.contactId ?? "").filter(Boolean));
  },

  async openEnrolments(lane, since) {
    const rows = await db.sdrLedger.findMany({
      where: {
        kind: "enrol",
        lane,
        status: { in: ["pending", "unknown", "enrolled"] },
        createdAt: { gte: since },
      },
      orderBy: { createdAt: "asc" },
      take: 50,
    });
    return rows.map(toRow);
  },

  async enrolmentsSince(campaignId, since) {
    const rows = await db.sdrLedger.findMany({
      where: {
        kind: "enrol",
        campaignId,
        status: { in: ["queued", "enrolled"] },
        createdAt: { gte: since },
      },
      take: 2000,
    });
    return rows.map(toRow);
  },

  async stageMoves(ptDate) {
    const rows = await db.sdrLedger.groupBy({
      by: ["stage"],
      where: { kind: "stage", ptDate, status: "done" },
      _count: { _all: true },
    });
    const out: Record<SdrStage, number> = { contacted: 0, interested: 0 };
    for (const r of rows) {
      const stage = asStage(r.stage);
      if (stage) out[stage] = r._count._all;
    }
    return out;
  },

  async exists(key) {
    const row = await db.sdrLedger.findUnique({
      where: { key },
      select: { status: true },
    });
    return row !== null && row.status !== "failed";
  },

  async laneDay(since) {
    const [lanes, settings, runs] = await Promise.all([
      db.sdrLane.findMany({ select: { lane: true, paused: true } }),
      db.sdrSettings.findUnique({ where: { id: "singleton" }, select: { paused: true } }),
      db.sdrRun.groupBy({
        by: ["lane", "status"],
        where: { startedAt: { gte: since }, mode: "live" },
        _count: { _all: true },
      }),
    ]);
    const globalPaused = settings?.paused ?? false;
    return SDR_LANES.map((lane): LaneDay => {
      const row = lanes.find((l) => l.lane === lane);
      const n = (status: string) =>
        runs.find((r) => r.lane === lane && r.status === status)?._count._all ?? 0;
      return {
        lane,
        paused: globalPaused || (row?.paused ?? true),
        succeeded: n("succeeded"),
        failed: n("failed"),
        blocked: n("blocked"),
      };
    });
  },
};
