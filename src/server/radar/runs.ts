import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { env } from "~/env";
import { Prisma, type RadarApifyRun } from "~/generated/prisma/client";
import {
  APIFY_TERMINAL_STATUSES,
  ApifyError,
  abortActorRun,
  buildRadarWebhook,
  getActorRun,
  getDatasetItems,
  getRunInput,
  getRunLog,
  apifyErrorItemText,
  isApifyCapacityError,
  isApifyItemLimitText,
  isApifyPlanLimitError,
  listActorRuns,
  resolveActorId,
  startActorRun,
  type ApifyAdHocWebhook,
  type ApifyRun,
} from "~/server/clients/apify";
import { db } from "~/server/clients/db";
import { advanceScan } from "./advance";
import {
  RADAR_ACTIVITY,
  RADAR_ACTORS,
  RADAR_ROSTER,
  RADAR_TIMING,
  RADAR_WEBHOOK_SECRET_TRANSPORT,
  type RadarActorName,
} from "./config";
import { requestRadarTick } from "./dispatch";
import { applyProfileEnrichment } from "./enrich";
import {
  digIngestCutoffs,
  ingestActivityItems,
  type IngestCtx,
} from "./ingest";
import { runTimeoutSecsFor, type PlannedRun } from "./plan";
import { applyRepRechecks, ingestRosterItems } from "./roster";
import {
  detectRosterTruncation,
  maxTotal,
  rosterItemTotal,
  type RosterTruncationError,
} from "./roster-truncation";
import {
  isRadarConfigured,
  radarRouteUrl,
  radarWebhooksEnabled,
} from "./runtime";
import {
  DIG_PURPOSE_ACTIVITY,
  ROSTER_PURPOSES,
  RUN_PURPOSES,
  jsonValueSchema,
  type ApifyWebhookPayload,
  type JsonValue,
  type RunPurpose,
} from "./types";

// Apify run lifecycle (docs/competitor-radar.md 3.3-3.5). Every transition is
// a conditional update on the expected status (plus the lockedBy token while
// processing), so duplicate webhooks, the tick's poll and concurrent
// processors are safe: exactly one caller wins each claim.

export type Deadline = { deadlineAt: number };

export type ProcessRunOutcome =
  | "processed"
  | "failed"
  | "not_terminal"
  | "not_claimable"
  | "not_found";

export type WebhookResult =
  | { accepted: true; radarRunId: string }
  | { accepted: false; reason: "unknown_run" | "run_mismatch" };

const MINUTE_MS = 60_000;

// ---- small shared helpers (used across WP2) ----

export function newToken(prefix: string): string {
  return `${prefix}${randomUUID().replace(/-/g, "")}`;
}

export function hasTime(o: Deadline): boolean {
  return Date.now() < o.deadlineAt - RADAR_TIMING.deadlineReserveMs;
}

export function isUniqueViolation(error: Error): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

export function errorMessage(error: Error | string | null | undefined): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "error";
}

const ACTOR_NAMES: readonly string[] = Object.values(RADAR_ACTORS);

function actorNameOf(name: string): RadarActorName | null {
  if (!ACTOR_NAMES.includes(name)) return null;
  return Object.values(RADAR_ACTORS).find((a) => a === name) ?? null;
}

const runPurposeSchema = z.enum(RUN_PURPOSES);

export function runPurposeOf(purpose: string): RunPurpose | null {
  const parsed = runPurposeSchema.safeParse(purpose);
  return parsed.success ? parsed.data : null;
}

function isRosterPurpose(purpose: RunPurpose | null): boolean {
  return ROSTER_PURPOSES.some((p) => p === purpose);
}

function parseJson(value: Prisma.JsonValue): JsonValue | null {
  const parsed = jsonValueSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function inputObjectOf(
  value: Prisma.JsonValue,
): Record<string, JsonValue> | null {
  const json = parseJson(value);
  if (json === null || typeof json !== "object" || Array.isArray(json)) {
    return null;
  }
  return json;
}

// Deep equality, independent of object key order.
export function jsonEqual(a: JsonValue, b: JsonValue): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((v, i) => {
      const other = b[i];
      return other !== undefined && jsonEqual(v, other);
    });
  }
  if (typeof a !== "object" || typeof b !== "object") return false;
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => {
    const av = a[k];
    const bv = b[k];
    return av !== undefined && bv !== undefined && jsonEqual(av, bv);
  });
}

function parseDate(iso: string | null): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function adoptData(run: ApifyRun, now: Date) {
  return {
    status: "running",
    apifyRunId: run.id,
    apifyActId: run.actId,
    datasetId: run.defaultDatasetId,
    apifyStatus: run.status,
    startedAt: parseDate(run.startedAt) ?? now,
    lockedAt: null,
    error: null,
  } satisfies Prisma.RadarApifyRunUpdateManyMutationInput;
}

// Moves a run to failed from one of `from`, counting it on the scan once.
async function failRun(
  row: Pick<RadarApifyRun, "id" | "scanId">,
  from: readonly string[],
  error: string,
): Promise<boolean> {
  const now = new Date();
  return db.$transaction(async (tx) => {
    const res = await tx.radarApifyRun.updateMany({
      where: { id: row.id, status: { in: [...from] } },
      data: {
        status: "failed",
        error: error.slice(0, 500),
        finishedAt: now,
        lockedBy: null,
        lockedAt: null,
      },
    });
    if (res.count !== 1) return false;
    await tx.radarScan.update({
      where: { id: row.scanId },
      data: { runsFailed: { increment: 1 } },
    });
    return true;
  });
}

// ---- creating and starting runs ----

export async function createRunRows(
  tx: Prisma.TransactionClient,
  scanId: string,
  runs: readonly PlannedRun[],
): Promise<number> {
  if (runs.length === 0) return 0;
  const res = await tx.radarApifyRun.createMany({
    data: runs.map((r) => ({
      scanId,
      purpose: r.purpose,
      batchNo: r.batchNo,
      actorName: r.actorName,
      input: r.input,
      repIds: r.repIds,
      personIds: r.personIds,
      isBaseline: r.isBaseline,
      competitorId: r.competitorId ?? null,
      maxItems: r.maxItems,
      maxChargeUsd: r.maxChargeUsd,
      status: "pending",
    })),
    skipDuplicates: true,
  });
  if (res.count > 0) {
    await tx.radarScan.update({
      where: { id: scanId },
      data: { runsTotal: { increment: res.count } },
    });
  }
  return res.count;
}

function webhooksFor(rowId: string, attempt: number): ApifyAdHocWebhook[] {
  const secret = env.RADAR_APIFY_WEBHOOK_SECRET;
  if (!radarWebhooksEnabled() || !secret) return [];
  return [
    buildRadarWebhook({
      radarRunId: rowId,
      attempt,
      requestUrl: radarRouteUrl("apify-webhook"),
      secret,
      transport: RADAR_WEBHOOK_SECRET_TRANSPORT,
    }),
  ];
}

async function adoptStartedRun(
  row: Pick<RadarApifyRun, "id" | "scanId">,
  run: ApifyRun,
): Promise<void> {
  const res = await db.radarApifyRun.updateMany({
    where: { id: row.id, status: "starting", apifyRunId: null },
    data: adoptData(run, new Date()),
  });
  if (res.count === 1) return;
  const current = await db.radarApifyRun.findUnique({
    where: { id: row.id },
    select: { apifyRunId: true },
  });
  if (current?.apifyRunId === run.id) return;
  // A webhook (or reconcile) adopted a different run for this row: ours is an
  // orphan. Abort it and count what it cost.
  console.warn(`[radar] orphan run aborted run=${run.id} row=${row.id}`);
  try {
    await abortActorRun(run.id);
    const final = await getActorRun(run.id);
    if (final.usageTotalUsd) {
      await db.radarScan.update({
        where: { id: row.scanId },
        data: { costUsd: { increment: final.usageTotalUsd } },
      });
    }
  } catch (error) {
    console.error(
      `[radar] orphan run ${run.id} abort failed: ${errorMessage(error instanceof Error ? error : null)}`,
    );
  }
}

export async function startRun(
  runId: string,
): Promise<"running" | "failed" | "pending" | "unknown" | "skipped"> {
  if (!isRadarConfigured()) return "skipped";
  const [row] = await db.radarApifyRun.updateManyAndReturn({
    where: { id: runId, status: "pending" },
    data: {
      status: "starting",
      attempts: { increment: 1 },
      lockedAt: new Date(),
    },
  });
  if (!row) return "skipped";

  const actorName = actorNameOf(row.actorName);
  const purpose = runPurposeOf(row.purpose);
  const input = inputObjectOf(row.input);
  if (!actorName || !purpose || !input) {
    await failRun(row, ["starting"], "invalid_run_row");
    return "failed";
  }

  let run: ApifyRun;
  try {
    run = await startActorRun({
      actorName,
      input,
      webhooks: webhooksFor(row.id, row.attempts),
      timeoutSecs: runTimeoutSecsFor(purpose),
      maxItems: row.maxItems ?? undefined,
      maxTotalChargeUsd: row.maxChargeUsd ?? undefined,
    });
  } catch (error) {
    return handleStartError(row, error instanceof Error ? error : null);
  }
  await adoptStartedRun(row, run);
  return "running";
}

async function handleStartError(
  row: RadarApifyRun,
  error: Error | null,
): Promise<"failed" | "pending" | "unknown"> {
  if (
    !(error instanceof ApifyError) ||
    error.status === null ||
    error.status >= 500
  ) {
    // Outcome unknown (timeout, network, 5xx, local bug): Apify may have
    // created and billed the run. Never POST again from here; a webhook
    // adopts it or the tick reconciles it (reconcileStart).
    console.warn(
      `[radar] start outcome unknown row=${row.id}: ${errorMessage(error)}`,
    );
    return "unknown";
  }
  // Too many runs of this account at once (memory or concurrency limit): a
  // definite rejection that clears as other runs finish, so the row goes
  // back to pending for the next wave instead of failing.
  if (isApifyCapacityError(error)) {
    await db.radarApifyRun.updateMany({
      where: { id: row.id, status: "starting", apifyRunId: null },
      data: {
        status: "pending",
        lockedAt: null,
        error: `apify capacity: ${error.errorType ?? error.status}`,
      },
    });
    return "pending";
  }
  if (error.status === 429 && row.attempts < RADAR_TIMING.maxStartAttempts) {
    await db.radarApifyRun.updateMany({
      where: { id: row.id, status: "starting", apifyRunId: null },
      data: { status: "pending", lockedAt: null, error: "apify 429" },
    });
    return "pending";
  }
  const code = isApifyPlanLimitError(error)
    ? "apify_plan_limit"
    : `start_failed: ${error.status}${error.errorType ? ` ${error.errorType}` : ""}`;
  console.warn(`[radar] start failed row=${row.id}: ${code}`);
  await failRun(row, ["starting"], code);
  return "failed";
}

export async function startPendingRuns(
  scanId: string,
  o: Deadline,
): Promise<{ started: number; failed: number; unknown: number }> {
  const tally = { started: 0, failed: 0, unknown: 0 };
  if (isRadarConfigured()) {
    const [scan, inFlight] = await Promise.all([
      db.radarScan.findUnique({ where: { id: scanId }, select: { kind: true } }),
      db.radarApifyRun.count({
        where: { scanId, status: { in: ["starting", "running"] } },
      }),
    ]);
    // Roster scans plan four runs per competitor: start them in waves so
    // the account's memory limit is never hit; the tick starts the rest.
    const cap =
      scan?.kind === "roster"
        ? RADAR_ROSTER.maxConcurrentRuns
        : RADAR_ACTIVITY.maxConcurrentRuns;
    const rows = await db.radarApifyRun.findMany({
      where: { scanId, status: "pending" },
      orderBy: [{ batchNo: "asc" }, { purpose: "asc" }],
      take: Math.max(0, cap - inFlight),
      select: { id: true },
    });
    for (const row of rows) {
      if (!hasTime(o)) break;
      const outcome = await startRun(row.id);
      if (outcome === "running") tally.started += 1;
      else if (outcome === "failed") tally.failed += 1;
      else if (outcome === "unknown") tally.unknown += 1;
    }
  }
  const pending = await db.radarApifyRun.count({
    where: { scanId, status: "pending" },
  });
  if (pending === 0) {
    await db.radarScan.updateMany({
      where: { id: scanId, status: "starting" },
      data: { status: "running", statusChangedAt: new Date() },
    });
  }
  return tally;
}

// A start whose outcome is unknown: find the run by its INPUT record.
export async function reconcileStart(
  runId: string,
  now: Date,
): Promise<"adopted" | "pending" | "failed" | "waiting"> {
  const row = await db.radarApifyRun.findUnique({ where: { id: runId } });
  if (
    row?.status !== "starting" ||
    row.apifyRunId !== null ||
    row.lockedAt === null
  ) {
    return "waiting";
  }
  const ageMs = now.getTime() - row.lockedAt.getTime();
  if (ageMs < RADAR_TIMING.startReconcileAfterMin * MINUTE_MS) return "waiting";
  const actorName = actorNameOf(row.actorName);
  const input = parseJson(row.input);
  if (!actorName || input === null) {
    await failRun(row, ["starting"], "invalid_run_row");
    return "failed";
  }

  const since = row.lockedAt.getTime() - MINUTE_MS;
  // A roster scan starts up to RADAR_ROSTER.maxConcurrentRuns runs of one
  // actor per wave; look back far enough to cover a burst.
  const candidates = (await listActorRuns(actorName, { limit: 100 })).filter(
    (r) => {
      const started = Date.parse(r.startedAt);
      return !Number.isNaN(started) && started >= since;
    },
  );
  const taken = new Set(
    (
      await db.radarApifyRun.findMany({
        where: { apifyRunId: { in: candidates.map((c) => c.id) } },
        select: { apifyRunId: true },
      })
    ).map((r) => r.apifyRunId),
  );
  for (const candidate of candidates) {
    if (taken.has(candidate.id)) continue;
    const candidateInput = await getRunInput(candidate.id);
    if (candidateInput === null || !jsonEqual(candidateInput, input)) continue;
    const run = await getActorRun(candidate.id);
    const res = await db.radarApifyRun.updateMany({
      where: { id: row.id, status: "starting", apifyRunId: null },
      data: adoptData(run, now),
    });
    if (res.count === 1) {
      console.warn(`[radar] start reconciled row=${row.id} run=${run.id}`);
      return "adopted";
    }
    return "waiting";
  }

  if (ageMs < RADAR_TIMING.startReconcileGiveUpMin * MINUTE_MS)
    return "waiting";
  // No run was ever created: retrying is safe.
  if (row.attempts < RADAR_TIMING.maxStartAttempts) {
    const res = await db.radarApifyRun.updateMany({
      where: { id: row.id, status: "starting", apifyRunId: null },
      data: { status: "pending", lockedAt: null },
    });
    return res.count === 1 ? "pending" : "waiting";
  }
  return (await failRun(row, ["starting"], "start_unknown"))
    ? "failed"
    : "waiting";
}

// ---- webhook ----

export async function handleApifyWebhook(
  p: ApifyWebhookPayload,
): Promise<WebhookResult> {
  let row = p.radarRunId
    ? await db.radarApifyRun.findUnique({ where: { id: p.radarRunId } })
    : null;
  if (!row && p.apifyRunId) {
    row = await db.radarApifyRun.findUnique({
      where: { apifyRunId: p.apifyRunId },
    });
  }
  if (!row) return { accepted: false, reason: "unknown_run" };

  if (p.apifyRunId && row.apifyRunId === null) {
    const scan = await db.radarScan.findUnique({
      where: { id: row.scanId },
      select: { status: true },
    });
    const lateAdopt =
      scan?.status === "running" || scan?.status === "enriching";
    try {
      await db.radarApifyRun.updateMany({
        where: {
          id: row.id,
          apifyRunId: null,
          OR: [
            { status: "starting" },
            ...(lateAdopt
              ? [{ status: "failed", error: "start_unknown" }]
              : []),
          ],
        },
        data: {
          apifyRunId: p.apifyRunId,
          ...(p.datasetId ? { datasetId: p.datasetId } : {}),
          status: "running",
          // never had a 201: start the poll clock now so the tick backstop
          // picks the run up if this delivery's processing dies
          startedAt: new Date(),
          lockedAt: null,
          error: null,
        },
      });
    } catch (error) {
      if (!(error instanceof Error) || !isUniqueViolation(error)) throw error;
    }
    row = (await db.radarApifyRun.findUnique({ where: { id: row.id } })) ?? row;
  }

  if (!p.apifyRunId || row.apifyRunId !== p.apifyRunId) {
    console.warn(`[radar] webhook run mismatch row=${row.id}`);
    return { accepted: false, reason: "run_mismatch" };
  }
  console.warn(`[radar] webhook accepted row=${row.id}`);
  return { accepted: true, radarRunId: row.id };
}

// ---- processing ----

class LeaseLostError extends Error {
  constructor() {
    super("lease_lost");
    this.name = "LeaseLostError";
  }
}

type PageCounts = {
  items: number;
  inserted: number;
  signals: number;
  baseline: number;
  // New rows from CEO lead dig runs (counted apart from signalsInserted and
  // baselineSignals: they are neither this scan's activity nor a baseline).
  dig?: number;
  // Roster runs: the search total reported so far (running max), persisted
  // per page so a resumed run still knows it.
  totalAvailable?: number | null;
};

async function commitPage(
  row: RadarApifyRun,
  token: string,
  nextOffset: number,
  counts: PageCounts,
): Promise<void> {
  await db.$transaction(async (tx) => {
    const res = await tx.radarApifyRun.updateMany({
      where: { id: row.id, lockedBy: token },
      data: {
        processedOffset: nextOffset,
        itemCount: { increment: counts.items },
        insertedCount: { increment: counts.inserted },
        ...(counts.totalAvailable != null
          ? { totalAvailable: counts.totalAvailable }
          : {}),
      },
    });
    if (res.count !== 1) throw new LeaseLostError();
    await tx.radarScan.update({
      where: { id: row.scanId },
      data: {
        itemsFetched: { increment: counts.items },
        signalsInserted: { increment: counts.signals },
        baselineSignals: { increment: counts.baseline },
        ...(counts.dig ? { digSignals: { increment: counts.dig } } : {}),
      },
    });
  });
}

async function release(
  row: RadarApifyRun,
  token: string,
  data: Prisma.RadarApifyRunUpdateManyMutationInput,
): Promise<void> {
  await db.radarApifyRun.updateMany({
    where: { id: row.id, lockedBy: token },
    data: { status: "running", lockedBy: null, ...data },
  });
}

async function ingestPage(
  purpose: RunPurpose,
  ctx: IngestCtx,
  row: RadarApifyRun,
  items: JsonValue[],
): Promise<PageCounts> {
  switch (purpose) {
    case "reactions":
    case "comments": {
      const r = await ingestActivityItems(ctx, {
        purpose,
        repIds: row.repIds,
        items,
        isBaseline: row.isBaseline,
      });
      return {
        items: items.length,
        inserted: r.inserted,
        signals: r.inserted,
        baseline: r.insertedBaseline,
      };
    }
    case "dig_reactions":
    case "dig_comments": {
      // Same ingest path and dedupe; the rows are baseline rows (the plan
      // sets isBaseline), so they are stored and tiered but never posted.
      // Engagements newer than the rep's last regular run are left to the
      // next regular run, which posts them (digIngestCutoffs).
      const activity = DIG_PURPOSE_ACTIVITY[purpose];
      const r = await ingestActivityItems(ctx, {
        purpose: activity,
        repIds: row.repIds,
        items,
        isBaseline: true,
        actedUpTo: await digIngestCutoffs({
          scanId: row.scanId,
          purpose: activity,
          repIds: row.repIds,
          now: ctx.now,
        }),
      });
      return {
        items: items.length,
        inserted: r.inserted,
        signals: 0,
        baseline: 0,
        dig: r.inserted,
      };
    }
    case "roster_sales":
    case "roster_leaders":
    case "roster_solutions":
    case "roster_account_mgmt": {
      // Error rows (e.g. a plan-limit message) are not people: itemCount of a
      // roster run counts people, which truncation detection compares.
      const people = items.filter((item) => apifyErrorItemText(item) === null);
      const r = await ingestRosterItems(ctx, { items: people });
      return {
        items: people.length,
        inserted: r.joined,
        signals: 0,
        baseline: 0,
      };
    }
    case "enrich_authors":
    case "roster_recheck":
      return { items: items.length, inserted: 0, signals: 0, baseline: 0 };
  }
}

// Truncation of a SUCCEEDED roster run (roster-truncation.ts). Only a short
// run with no other evidence reads the run log (best effort, a few short
// runs a week): the employees actor reports the free-plan cap only there.
async function rosterTruncationOf(
  row: RadarApifyRun,
  run: ApifyRun,
  a: {
    itemsReturned: number;
    totalAvailable: number | null;
    limitText: boolean;
  },
): Promise<RosterTruncationError | null> {
  const base = {
    itemsReturned: a.itemsReturned,
    maxItems: row.maxItems,
    totalAvailable: a.totalAvailable,
  };
  const found = detectRosterTruncation({ ...base, limitText: a.limitText });
  if (found !== null || row.maxItems === null) return found;
  if (a.itemsReturned >= row.maxItems) return null;
  // The actor's total says the run is complete: no log read needed.
  if (a.totalAvailable !== null && a.totalAvailable <= a.itemsReturned) {
    return null;
  }
  let log: string | null = null;
  try {
    log = await getRunLog(run.id, { maxChars: RADAR_ROSTER.logMaxChars });
  } catch (error) {
    console.warn(
      `[radar] roster run ${row.id}: run log unavailable (${errorMessage(error instanceof Error ? error : null)})`,
    );
  }
  return detectRosterTruncation({
    ...base,
    limitText: isApifyItemLimitText(log),
  });
}

// Reads the dataset (page by page for ingest purposes; whole for the small
// profile-scraper runs, whose "not returned" logic needs every item).
// planLimited: the actor stopped early on an Apify plan limit (statusMessage
// or an error row), so what it did not return proves nothing.
// truncation: a SUCCEEDED roster run returned fewer people than its search
// has (it stays processed, but must not feed missing-rep re-checks).
async function readAndIngest(
  row: RadarApifyRun,
  purpose: RunPurpose,
  token: string,
  run: ApifyRun,
  o: Deadline,
): Promise<
  | { planLimited: boolean; truncation: RosterTruncationError | null }
  | "deadline"
> {
  let planLimited = isApifyItemLimitText(run.statusMessage);
  const roster = isRosterPurpose(purpose);
  let totalAvailable = row.totalAvailable;
  let peopleRead = 0;
  const ctx: IngestCtx = { scanId: row.scanId, runId: row.id, now: new Date() };
  const limit = RADAR_ACTIVITY.datasetPageSize;
  const collectAll =
    purpose === "enrich_authors" || purpose === "roster_recheck";
  let offset = collectAll ? 0 : row.processedOffset;
  const collected: JsonValue[] = [];

  for (;;) {
    if (!hasTime(o)) {
      await release(row, token, { lastPolledAt: null });
      await requestRadarTick({
        delaySec: 0,
        reason: `resume:${row.id}:${offset}`,
      });
      return "deadline";
    }
    const page = await getDatasetItems(run.defaultDatasetId, { offset, limit });
    if (page.items.length === 0) break;
    for (const item of page.items) {
      if (isApifyItemLimitText(apifyErrorItemText(item))) planLimited = true;
      if (roster)
        totalAvailable = maxTotal(totalAvailable, rosterItemTotal(item));
    }
    if (collectAll) {
      collected.push(
        ...page.items.filter((item) => apifyErrorItemText(item) === null),
      );
    } else {
      const counts = await ingestPage(purpose, ctx, row, page.items);
      if (roster) {
        counts.totalAvailable = totalAvailable;
        peopleRead += counts.items;
      }
      await commitPage(row, token, offset + limit, counts);
    }
    offset += limit;
    if (page.total !== null && offset >= page.total) break;
  }

  if (collectAll) {
    const runSucceeded = run.status === "SUCCEEDED" && !planLimited;
    let inserted = 0;
    if (purpose === "enrich_authors") {
      const urls = inputObjectOf(row.input)?.urls;
      const r = await applyProfileEnrichment(ctx, {
        personIds: row.personIds,
        urls: Array.isArray(urls)
          ? urls.map((u) => (typeof u === "string" ? u : ""))
          : [],
        items: collected,
        runSucceeded,
        planLimited,
      });
      inserted = r.enriched + r.noCompany;
      await db.radarScan.update({
        where: { id: row.scanId },
        data: { personsEnriched: { increment: r.enriched + r.noCompany } },
      });
    } else {
      const r = await applyRepRechecks(ctx, {
        repIds: row.repIds,
        items: collected,
        runSucceeded,
      });
      inserted = r.departed + r.outOfScope;
    }
    await commitPage(row, token, offset, {
      items: collected.length,
      inserted,
      signals: 0,
      baseline: 0,
    });
  }
  const truncation =
    roster && run.status === "SUCCEEDED"
      ? await rosterTruncationOf(row, run, {
          // row.itemCount: people committed by earlier (resumed) claims.
          itemsReturned: row.itemCount + peopleRead,
          totalAvailable,
          limitText: planLimited,
        })
      : null;
  return { planLimited, truncation };
}

async function finishRun(
  row: RadarApifyRun,
  purpose: RunPurpose | null,
  token: string,
  run: ApifyRun,
  // keepProcessed: a SUCCEEDED run that is recorded with an error but is not
  // a failure (a truncated roster run: its items are real and ingested).
  override?: { error: string; countCost: boolean; keepProcessed?: boolean },
): Promise<"processed" | "failed" | null> {
  const now = new Date();
  const succeeded =
    run.status === "SUCCEEDED" &&
    (!override || override.keepProcessed === true);
  const status = succeeded ? "processed" : "failed";
  const error = override?.error ?? (succeeded ? null : `apify ${run.status}`);
  const cost = override && !override.countCost ? 0 : (run.usageTotalUsd ?? 0);
  const ok = await db.$transaction(async (tx) => {
    const res = await tx.radarApifyRun.updateMany({
      where: { id: row.id, lockedBy: token },
      data: {
        status,
        error,
        apifyStatus: run.status,
        costUsd: cost,
        finishedAt: parseDate(run.finishedAt) ?? now,
        processedAt: now,
        lockedBy: null,
        lockedAt: null,
      },
    });
    if (res.count !== 1) return false;
    await tx.radarScan.update({
      where: { id: row.scanId },
      data: {
        costUsd: { increment: cost },
        ...(succeeded ? {} : { runsFailed: { increment: 1 } }),
      },
    });
    if (
      succeeded &&
      (purpose === "reactions" || purpose === "comments") &&
      row.repIds.length > 0
    ) {
      await tx.radarRep.updateMany({
        where: { id: { in: row.repIds } },
        data: { lastScannedAt: now },
      });
    }
    return true;
  });
  return ok ? status : null;
}

async function advanceSafely(scanId: string, o: Deadline): Promise<void> {
  try {
    await advanceScan(scanId, o);
  } catch (error) {
    console.error(
      `[radar] advance scan ${scanId} failed: ${errorMessage(error instanceof Error ? error : null)}`,
    );
  }
}

export async function processApifyRun(
  radarRunId: string,
  o: { source: "webhook" | "tick" } & Deadline,
): Promise<ProcessRunOutcome> {
  const now = new Date();
  const token = newToken("prc_");
  const staleBefore = new Date(
    now.getTime() - RADAR_TIMING.processingStaleMin * MINUTE_MS,
  );
  const [row] = await db.radarApifyRun.updateManyAndReturn({
    where: {
      id: radarRunId,
      apifyRunId: { not: null },
      OR: [
        { status: { in: ["starting", "running"] } },
        { status: "processing", lockedAt: { lt: staleBefore } },
      ],
    },
    data: {
      status: "processing",
      lockedBy: token,
      lockedAt: now,
      lastPolledAt: now,
    },
  });
  if (!row) {
    const exists = await db.radarApifyRun.findUnique({
      where: { id: radarRunId },
      select: { id: true },
    });
    return exists ? "not_claimable" : "not_found";
  }
  const apifyRunId = row.apifyRunId;
  if (apifyRunId === null) {
    await release(row, token, {});
    return "not_claimable";
  }

  try {
    const run = await getActorRun(apifyRunId);
    const purpose = runPurposeOf(row.purpose);
    const actorName = actorNameOf(row.actorName);
    const expectedActId =
      row.apifyActId ?? (actorName ? await resolveActorId(actorName) : null);
    if (!purpose || run.actId !== expectedActId) {
      console.error(`[radar] actor mismatch row=${row.id} run=${run.id}`);
      const outcome = await finishRun(row, purpose, token, run, {
        error: purpose ? "actor_mismatch" : "invalid_run_row",
        countCost: false,
      });
      if (outcome === null) return "not_claimable";
      await advanceSafely(row.scanId, o);
      return outcome;
    }
    if (!APIFY_TERMINAL_STATUSES.has(run.status)) {
      await release(row, token, { apifyStatus: run.status });
      return "not_terminal";
    }

    const read = await readAndIngest(row, purpose, token, run, o);
    if (read === "deadline") return "not_terminal";
    if (read.planLimited) {
      console.warn(
        `[radar] run ${row.id} stopped on an Apify plan limit (${run.statusMessage ?? "error item"})`,
      );
    }
    if (read.truncation) {
      console.warn(
        `[radar] roster run ${row.id} (${row.purpose}) is truncated: ${read.truncation}`,
      );
    }

    // A SUCCEEDED roster run's plan limit is judged by truncation detection
    // (a run that returned everything it asked for is complete).
    const rosterJudged = isRosterPurpose(purpose) && run.status === "SUCCEEDED";
    const outcome = await finishRun(
      row,
      purpose,
      token,
      run,
      read.truncation
        ? { error: read.truncation, countCost: true, keepProcessed: true }
        : read.planLimited && !rosterJudged
          ? { error: "apify_plan_limit", countCost: true }
          : undefined,
    );
    if (outcome === null) return "not_claimable";
    await advanceSafely(row.scanId, o);
    return outcome;
  } catch (error) {
    if (error instanceof LeaseLostError) {
      console.warn(`[radar] processing lease lost row=${row.id}`);
      return "not_claimable";
    }
    const message = errorMessage(error instanceof Error ? error : null);
    console.error(`[radar] process run ${row.id} failed: ${message}`);
    await release(row, token, { error: message.slice(0, 500) });
    return "not_terminal";
  }
}
