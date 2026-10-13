import "server-only";

import { db } from "~/server/clients/db";
import { advanceCeoLeadPhase } from "./ceo-leads";
import { selectPersonsToEnrich } from "./enrich";
import { finalizeActivityScan, finalizeRosterScan } from "./finalize";
import { planEnrichmentRuns, planRecheckRuns, type PlannedRun } from "./plan";
import { selectRecheckCandidates } from "./roster";
import {
  createRunRows,
  newToken,
  startPendingRuns,
  type Deadline,
} from "./runs";
import { getRadarSettings } from "./settings";
import { SCAN_STATUSES, TERMINAL_RUN_STATUSES, type ScanStatus } from "./types";

// Scan state machine (docs/competitor-radar.md 3.6):
// starting -> running -> enriching -> finalizing -> completed|partial|failed.
// Every transition is a conditional updateMany; only the caller whose update
// matched continues, so concurrent processors advance a scan exactly once.
// An activity scan's "enriching" phase has two more claimed steps before it
// finalizes (docs/competitor-radar.md 4.8): the CEO lead dig (digPlannedAt)
// and the enrichment of the dig's new authors (digEnrichAt).

const MAX_STEPS = 8;

function parseStatus(value: string): ScanStatus | null {
  return SCAN_STATUSES.find((s) => s === value) ?? null;
}

async function nonTerminalRuns(scanId: string): Promise<number> {
  return db.radarApifyRun.count({
    where: { scanId, status: { notIn: [...TERMINAL_RUN_STATUSES] } },
  });
}

// Plans the second phase of a scan whose runs are all terminal: author
// enrichment (activity) or rep re-checks (roster). Read-only apart from
// idempotent bookkeeping; the caller inserts the rows atomically with the
// running -> enriching transition.
async function planSecondPhase(scan: {
  id: string;
  kind: string;
}): Promise<{ runs: PlannedRun[]; personIds: string[] }> {
  if (scan.kind === "activity") {
    const settings = await getRadarSettings();
    const persons = await selectPersonsToEnrich(
      scan.id,
      settings.enrichMaxPersonsPerScan,
    );
    return {
      runs: persons.length > 0 ? planEnrichmentRuns(persons, 1) : [],
      personIds: persons.map((p) => p.id),
    };
  }
  const reps = await selectRecheckCandidates(scan.id, new Date());
  return { runs: planRecheckRuns(reps, 1), personIds: [] };
}

export async function advanceScan(
  scanId: string,
  o: Deadline,
): Promise<ScanStatus | null> {
  for (let step = 0; step < MAX_STEPS; step++) {
    const scan = await db.radarScan.findUnique({
      where: { id: scanId },
      select: { id: true, kind: true, status: true },
    });
    if (!scan) return null;
    const status = parseStatus(scan.status);
    const now = new Date();

    switch (status) {
      case "starting": {
        const pending = await db.radarApifyRun.count({
          where: { scanId, status: "pending" },
        });
        if (pending > 0) return status; // a starter or the tick owns them
        await db.radarScan.updateMany({
          where: { id: scanId, status: "starting" },
          data: { status: "running", statusChangedAt: now },
        });
        continue;
      }
      case "running": {
        if ((await nonTerminalRuns(scanId)) > 0) return status;
        const plan = await planSecondPhase(scan);
        // The transition and the new run rows commit together, so no other
        // advancer can see "enriching" without its runs and finalize early.
        const won = await db.$transaction(async (tx) => {
          const res = await tx.radarScan.updateMany({
            where: { id: scanId, status: "running" },
            data: { status: "enriching", statusChangedAt: now },
          });
          if (res.count !== 1) return false;
          if (plan.personIds.length > 0) {
            await tx.radarPerson.updateMany({
              where: { id: { in: plan.personIds } },
              data: { enrichRequestedAt: now },
            });
          }
          await createRunRows(tx, scanId, plan.runs);
          return true;
        });
        if (won && plan.runs.length > 0) await startPendingRuns(scanId, o);
        continue;
      }
      case "enriching": {
        if ((await nonTerminalRuns(scanId)) > 0) return status;
        if ((await advanceCeoLeadPhase(scanId, o)) === "continue") continue;
        const token = newToken("fin_");
        const won = await db.radarScan.updateMany({
          where: { id: scanId, status: "enriching" },
          data: {
            status: "finalizing",
            statusChangedAt: now,
            lockedBy: token,
            lockedAt: now,
          },
        });
        if (won.count !== 1) continue;
        if (scan.kind === "roster") await finalizeRosterScan(scanId, token, o);
        else await finalizeActivityScan(scanId, token, o);
        continue;
      }
      default:
        // finalizing (the tick reclaims a stale lock) or terminal
        return status;
    }
  }
  const final = await db.radarScan.findUnique({
    where: { id: scanId },
    select: { status: true },
  });
  return final ? parseStatus(final.status) : null;
}
