import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApifyModule from "~/server/clients/apify";
import type * as IngestModule from "./ingest";
import type * as RosterModule from "./roster";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));
vi.mock("~/env", async () => (await import("./testing/harness")).envModule);
vi.mock(
  "./quality-model",
  async () => (await import("./testing/harness")).qualityModelMock,
);
vi.mock("~/server/clients/apify", async (orig) => ({
  ...(await orig<typeof ApifyModule>()),
  ...(await import("./testing/harness")).apifyMock,
}));
vi.mock(
  "~/server/clients/qstash",
  async () => (await import("./testing/harness")).qstashMock,
);

const m = vi.hoisted(() => ({
  ingestActivityItems: vi.fn(),
  ingestRosterItems: vi.fn(),
  advanceScan: vi.fn(),
  requestRadarTick: vi.fn(),
}));
vi.mock("./ingest", async (orig) => ({
  ...(await orig<typeof IngestModule>()),
  ingestActivityItems: m.ingestActivityItems,
}));
vi.mock("./roster", async (orig) => ({
  ...(await orig<typeof RosterModule>()),
  ingestRosterItems: m.ingestRosterItems,
}));
vi.mock("./advance", () => ({ advanceScan: m.advanceScan }));
vi.mock("./dispatch", () => ({ requestRadarTick: m.requestRadarTick }));

import { ApifyError } from "~/server/clients/apify";
import {
  handleApifyWebhook,
  processApifyRun,
  reconcileStart,
  startPendingRuns,
  startRun,
} from "./runs";
import { fakeDb, type FakeRow } from "./testing/fake-db";
import { str } from "./testing/fixtures";
import {
  actIdOf,
  apifyMock,
  apifySim,
  deadline,
  resetEnv,
} from "./testing/harness";
import type { IngestCtx } from "./ingest";
import type { JsonValue } from "./types";

const ACTOR = "harvestapi~linkedin-profile-reactions";
const INPUT = {
  profiles: ["https://www.linkedin.com/in/ACwAAExampleRepUrn0001"],
  maxItems: 10,
  postedLimit: "month",
};

function seedScan(status = "running"): FakeRow {
  return fakeDb.seed("radarScan", {
    kind: "activity",
    trigger: "manual",
    slotKey: `activity:manual:${Math.random()}`,
    status,
  });
}

function seedRun(scan: FakeRow, data: FakeRow = {}): FakeRow {
  return fakeDb.seed("radarApifyRun", {
    scanId: scan.id,
    purpose: "reactions",
    batchNo: fakeDb.tables.radarApifyRun.length + 1,
    actorName: ACTOR,
    input: INPUT,
    repIds: ["rep_1"],
    maxItems: 10,
    maxChargeUsd: 0.02,
    ...data,
  });
}

// A running row adopted to a simulated Apify run.
async function seedStartedRun(scan: FakeRow): Promise<FakeRow> {
  const row = seedRun(scan);
  await startRun(str(row.id));
  return row;
}

function row(id: FakeRow[string]) {
  const found = fakeDb.tables.radarApifyRun.find((r) => r.id === id);
  if (!found) throw new Error("row missing");
  return found;
}

beforeEach(() => {
  vi.resetAllMocks();
  fakeDb.reset();
  apifySim.reset();
  apifySim.install();
  resetEnv();
  m.ingestActivityItems.mockImplementation(
    async (_ctx: IngestCtx, a: { items: JsonValue[] }) => ({
      parsed: a.items.length,
      skipped: {},
      inserted: a.items.length,
      insertedBaseline: 0,
      insertedByStatus: {
        pending_enrichment: 0,
        ready: a.items.length,
        excluded: 0,
      },
    }),
  );
  m.ingestRosterItems.mockImplementation(
    async (_ctx: IngestCtx, a: { items: JsonValue[] }) => ({
      upserted: a.items.length,
      joined: a.items.length,
      outOfScope: 0,
      roleChanged: 0,
      skippedNotTracked: 0,
      skippedNoCompetitor: 0,
      skippedInvalid: 0,
    }),
  );
  m.advanceScan.mockResolvedValue("running");
  m.requestRadarTick.mockResolvedValue(true);
});

describe("startRun", () => {
  it("claims, starts and adopts the run; webhooks are omitted when disabled", async () => {
    const scan = seedScan("starting");
    const r = seedRun(scan);
    expect(await startRun(str(r.id))).toBe("running");
    const call = apifyMock.startActorRun.mock.calls[0]?.[0];
    expect(call).toMatchObject({
      actorName: ACTOR,
      input: INPUT,
      webhooks: [],
      timeoutSecs: 1800,
      maxItems: 10,
      maxTotalChargeUsd: 0.02,
    });
    expect(row(r.id)).toMatchObject({
      status: "running",
      apifyRunId: "apifyRun0001",
      apifyActId: actIdOf(ACTOR),
      attempts: 1,
    });
    // A second start of the same row never POSTs again.
    expect(await startRun(str(r.id))).toBe("skipped");
    expect(apifyMock.startActorRun).toHaveBeenCalledTimes(1);
  });

  it("attaches the ad-hoc webhook when NEXT_PUBLIC_APP_URL is public and the secret is set", async () => {
    resetEnv({
      NEXT_PUBLIC_APP_URL: "https://radar.example.com",
      RADAR_APIFY_WEBHOOK_SECRET: "w".repeat(40),
    });
    const r = seedRun(seedScan("starting"));
    await startRun(str(r.id));
    const webhooks = apifyMock.startActorRun.mock.calls[0]?.[0].webhooks ?? [];
    expect(webhooks).toHaveLength(1);
    expect(webhooks[0]?.requestUrl).toBe(
      "https://radar.example.com/api/radar/apify-webhook",
    );
    expect(webhooks[0]?.idempotencyKey).toBe(`radar-${str(r.id)}-1`);
    expect(webhooks[0]?.payloadTemplate).toContain(str(r.id));
  });

  it("a 4xx fails the run; a 402 is apify_plan_limit", async () => {
    const scan = seedScan("starting");
    const a = seedRun(scan);
    const b = seedRun(scan);
    apifyMock.startActorRun.mockRejectedValueOnce(
      new ApifyError("bad input", 400, false, "invalid-input"),
    );
    apifyMock.startActorRun.mockRejectedValueOnce(
      new ApifyError("pay", 402, false, null),
    );
    expect(await startRun(str(a.id))).toBe("failed");
    expect(await startRun(str(b.id))).toBe("failed");
    expect(row(a.id)).toMatchObject({
      status: "failed",
      error: "start_failed: 400 invalid-input",
    });
    expect(row(b.id)).toMatchObject({
      status: "failed",
      error: "apify_plan_limit",
    });
    expect(fakeDb.tables.radarScan[0]?.runsFailed).toBe(2);
  });

  it("a 502 or a timeout leaves the row starting and never POSTs again", async () => {
    const scan = seedScan("starting");
    const a = seedRun(scan);
    const b = seedRun(scan);
    apifyMock.startActorRun.mockRejectedValueOnce(
      new ApifyError("gateway", 502, false, null),
    );
    apifyMock.startActorRun.mockRejectedValueOnce(
      new ApifyError("timeout", null, false, "timeout"),
    );
    expect(await startRun(str(a.id))).toBe("unknown");
    expect(await startRun(str(b.id))).toBe("unknown");
    expect(row(a.id).status).toBe("starting");
    expect(row(b.id).status).toBe("starting");
    await startPendingRuns(str(scan.id), deadline());
    expect(apifyMock.startActorRun).toHaveBeenCalledTimes(2);
  });

  it("a 429 goes back to pending until the attempts are exhausted", async () => {
    const r = seedRun(seedScan("starting"));
    apifyMock.startActorRun.mockRejectedValue(
      new ApifyError("slow down", 429, true, null),
    );
    expect(await startRun(str(r.id))).toBe("pending");
    expect(row(r.id).status).toBe("pending");
    expect(await startRun(str(r.id))).toBe("pending");
    expect(await startRun(str(r.id))).toBe("failed");
    expect(row(r.id)).toMatchObject({ status: "failed", attempts: 3 });
  });

  it("aborts and costs an orphan run when another run was adopted first", async () => {
    const scan = seedScan("starting");
    const r = seedRun(scan);
    apifyMock.startActorRun.mockImplementationOnce(async () => {
      // the webhook of an earlier attempt adopted a different run meanwhile
      row(r.id).apifyRunId = "otherRun0001";
      row(r.id).status = "running";
      return {
        id: "orphanRun001",
        actId: actIdOf(ACTOR),
        status: "RUNNING",
        defaultDatasetId: "datasetOrphan1",
        startedAt: new Date().toISOString(),
        finishedAt: null,
        statusMessage: null,
        usageTotalUsd: 0,
      };
    });
    apifyMock.getActorRun.mockResolvedValueOnce({
      id: "orphanRun001",
      actId: actIdOf(ACTOR),
      status: "ABORTED",
      defaultDatasetId: "datasetOrphan1",
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      statusMessage: null,
      usageTotalUsd: 0.05,
    });
    await startRun(str(r.id));
    expect(apifyMock.abortActorRun).toHaveBeenCalledWith("orphanRun001");
    expect(row(r.id).apifyRunId).toBe("otherRun0001");
    expect(fakeDb.tables.radarScan[0]?.costUsd).toBeCloseTo(0.05);
  });

  it("startPendingRuns moves the scan to running once nothing is pending", async () => {
    const scan = seedScan("starting");
    seedRun(scan);
    seedRun(scan);
    const tally = await startPendingRuns(str(scan.id), deadline());
    expect(tally).toEqual({ started: 2, failed: 0, unknown: 0 });
    expect(fakeDb.tables.radarScan[0]?.status).toBe("running");
  });
});

describe("reconcileStart", () => {
  it("adopts the run whose INPUT record matches", async () => {
    const r = seedRun(seedScan("running"), {
      status: "starting",
      attempts: 1,
      lockedAt: new Date(Date.now() - 3 * 60_000),
    });
    apifyMock.listActorRuns.mockResolvedValue([
      {
        id: "someoneElse1",
        actId: actIdOf(ACTOR),
        status: "RUNNING",
        startedAt: new Date().toISOString(),
      },
      {
        id: "ourLostRun01",
        actId: actIdOf(ACTOR),
        status: "RUNNING",
        startedAt: new Date().toISOString(),
      },
    ]);
    apifyMock.getRunInput.mockImplementation(async (id) =>
      id === "ourLostRun01"
        ? { postedLimit: "month", maxItems: 10, profiles: INPUT.profiles }
        : {
            profiles: ["https://www.linkedin.com/in/someone-else"],
            maxItems: 10,
            postedLimit: "month",
          },
    );
    apifyMock.getActorRun.mockResolvedValue({
      id: "ourLostRun01",
      actId: actIdOf(ACTOR),
      status: "RUNNING",
      defaultDatasetId: "datasetLost01",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      statusMessage: null,
      usageTotalUsd: null,
    });
    expect(await reconcileStart(str(r.id), new Date())).toBe("adopted");
    expect(row(r.id)).toMatchObject({
      status: "running",
      apifyRunId: "ourLostRun01",
    });
  });

  it("retries after 10 minutes without a match, then gives up as start_unknown", async () => {
    const r = seedRun(seedScan("running"), {
      status: "starting",
      attempts: 1,
      lockedAt: new Date(Date.now() - 11 * 60_000),
    });
    expect(await reconcileStart(str(r.id), new Date())).toBe("pending");
    row(r.id).status = "starting";
    row(r.id).attempts = 3;
    row(r.id).lockedAt = new Date(Date.now() - 11 * 60_000);
    expect(await reconcileStart(str(r.id), new Date())).toBe("failed");
    expect(row(r.id).error).toBe("start_unknown");
  });

  it("waits while the start is younger than 2 minutes", async () => {
    const r = seedRun(seedScan("running"), {
      status: "starting",
      lockedAt: new Date(),
    });
    expect(await reconcileStart(str(r.id), new Date())).toBe("waiting");
    expect(apifyMock.listActorRuns).not.toHaveBeenCalled();
  });
});

describe("handleApifyWebhook", () => {
  it("adopts a run whose 201 was lost", async () => {
    const r = seedRun(seedScan("running"), {
      status: "starting",
      attempts: 1,
      lockedAt: new Date(),
    });
    const res = await handleApifyWebhook({
      radarRunId: str(r.id),
      apifyRunId: "lateRun00001",
      status: "SUCCEEDED",
      datasetId: "lateDataset01",
      eventType: "ACTOR.RUN.SUCCEEDED",
    });
    expect(res).toEqual({ accepted: true, radarRunId: r.id });
    expect(row(r.id)).toMatchObject({
      status: "running",
      apifyRunId: "lateRun00001",
    });
  });

  it("rejects a run id that differs from the adopted one, and unknown rows", async () => {
    const scan = seedScan("running");
    const r = await seedStartedRun(scan);
    expect(
      await handleApifyWebhook({
        radarRunId: str(r.id),
        apifyRunId: "someOtherRun1",
      }),
    ).toEqual({ accepted: false, reason: "run_mismatch" });
    expect(
      await handleApifyWebhook({
        radarRunId: "c999999999999999999999999",
        apifyRunId: "nobody000001",
      }),
    ).toEqual({ accepted: false, reason: "unknown_run" });
  });

  it("can adopt a start_unknown row late while the scan is still active", async () => {
    const r = seedRun(seedScan("running"), {
      status: "failed",
      error: "start_unknown",
    });
    const res = await handleApifyWebhook({
      radarRunId: str(r.id),
      apifyRunId: "veryLateRun1",
    });
    expect(res.accepted).toBe(true);
    expect(row(r.id).status).toBe("running");
  });
});

describe("processApifyRun", () => {
  it("claims once: a processed row is not claimable (duplicate webhook)", async () => {
    const r = await seedStartedRun(seedScan());
    apifySim.complete("apifyRun0001", [{ id: "1" }, { id: "2" }]);
    expect(
      await processApifyRun(str(r.id), { source: "webhook", ...deadline() }),
    ).toBe("processed");
    expect(
      await processApifyRun(str(r.id), { source: "webhook", ...deadline() }),
    ).toBe("not_claimable");
    expect(
      await processApifyRun("c000000000000000000099999", {
        source: "tick",
        ...deadline(),
      }),
    ).toBe("not_found");
    expect(m.ingestActivityItems).toHaveBeenCalledTimes(1);
    expect(row(r.id)).toMatchObject({
      status: "processed",
      itemCount: 2,
      insertedCount: 2,
      lockedBy: null,
      costUsd: 0.01,
    });
    const scan = fakeDb.tables.radarScan[0];
    expect(scan).toMatchObject({
      itemsFetched: 2,
      signalsInserted: 2,
      costUsd: 0.01,
    });
    expect(m.advanceScan).toHaveBeenCalledTimes(1);
  });

  it("two concurrent processors: exactly one processes", async () => {
    const r = await seedStartedRun(seedScan());
    apifySim.complete("apifyRun0001", [{ id: "1" }]);
    const outcomes = await Promise.all([
      processApifyRun(str(r.id), { source: "webhook", ...deadline() }),
      processApifyRun(str(r.id), { source: "tick", ...deadline() }),
    ]);
    expect(outcomes.sort()).toEqual(["not_claimable", "processed"]);
    expect(m.ingestActivityItems).toHaveBeenCalledTimes(1);
  });

  it("releases a run that is not terminal yet", async () => {
    const r = await seedStartedRun(seedScan());
    expect(
      await processApifyRun(str(r.id), { source: "tick", ...deadline() }),
    ).toBe("not_terminal");
    expect(row(r.id)).toMatchObject({
      status: "running",
      lockedBy: null,
      apifyStatus: "RUNNING",
    });
    expect(m.ingestActivityItems).not.toHaveBeenCalled();
  });

  it("fails an actor mismatch without ingesting anything", async () => {
    const r = await seedStartedRun(seedScan());
    apifySim.complete("apifyRun0001", [{ id: "1" }]);
    const sim = apifySim.runs.get("apifyRun0001");
    if (sim) sim.actId = "actSomethingElse";
    expect(
      await processApifyRun(str(r.id), { source: "webhook", ...deadline() }),
    ).toBe("failed");
    expect(row(r.id)).toMatchObject({
      status: "failed",
      error: "actor_mismatch",
    });
    expect(m.ingestActivityItems).not.toHaveBeenCalled();
  });

  it("reads run.defaultDatasetId, page by page, offset += limit", async () => {
    const r = await seedStartedRun(seedScan());
    row(r.id).datasetId = "staleRowDataset";
    const items = Array.from({ length: 1100 }, (_, i) => ({ id: String(i) }));
    apifySim.complete("apifyRun0001", items, "TIMED-OUT");
    expect(
      await processApifyRun(str(r.id), { source: "tick", ...deadline() }),
    ).toBe("failed");
    const reads = apifyMock.getDatasetItems.mock.calls.map(([d, o]) => [
      d,
      o.offset,
      o.limit,
    ]);
    expect(reads).toEqual([
      ["dataset0001", 0, 500],
      ["dataset0001", 500, 500],
      ["dataset0001", 1000, 500],
    ]);
    // Partial data from a failed run is still ingested.
    expect(row(r.id)).toMatchObject({
      status: "failed",
      error: "apify TIMED-OUT",
      processedOffset: 1500,
      itemCount: 1100,
    });
    expect(fakeDb.tables.radarScan[0]?.runsFailed).toBe(1);
  });

  it("at the deadline releases with the offset kept and self-dispatches a tick", async () => {
    const r = await seedStartedRun(seedScan());
    apifySim.complete(
      "apifyRun0001",
      Array.from({ length: 800 }, (_, i) => ({ id: String(i) })),
    );
    // Time runs out while the first page is being ingested.
    const now = Date.now();
    const spy = vi.spyOn(Date, "now").mockReturnValue(now);
    let calls = 0;
    m.ingestActivityItems.mockImplementation(async () => {
      calls += 1;
      spy.mockReturnValue(now + 10_000_000);
      return {
        parsed: 0,
        skipped: {},
        inserted: 0,
        insertedBaseline: 0,
        insertedByStatus: { pending_enrichment: 0, ready: 0, excluded: 0 },
      };
    });
    const outcome = await processApifyRun(str(r.id), {
      source: "tick",
      deadlineAt: now + 60_000,
    });
    spy.mockRestore();
    m.ingestActivityItems.mockResolvedValue({
      parsed: 0,
      skipped: {},
      inserted: 0,
      insertedBaseline: 0,
      insertedByStatus: { pending_enrichment: 0, ready: 0, excluded: 0 },
    });
    expect(outcome).toBe("not_terminal");
    expect(calls).toBe(1);
    expect(row(r.id)).toMatchObject({
      status: "running",
      lockedBy: null,
      lastPolledAt: null,
      processedOffset: 500,
    });
    expect(m.requestRadarTick).toHaveBeenCalledWith({
      delaySec: 0,
      reason: `resume:${str(r.id)}:500`,
    });

    // The next claim resumes at processedOffset.
    apifyMock.getDatasetItems.mockClear();
    expect(
      await processApifyRun(str(r.id), { source: "tick", ...deadline() }),
    ).toBe("processed");
    expect(apifyMock.getDatasetItems.mock.calls[0]?.[1].offset).toBe(500);
  });

  it("an ingest error releases the row (offset kept) for a later retry", async () => {
    const r = await seedStartedRun(seedScan());
    apifySim.complete("apifyRun0001", [{ id: "1" }]);
    m.ingestActivityItems.mockRejectedValueOnce(new Error("db hiccup"));
    expect(
      await processApifyRun(str(r.id), { source: "tick", ...deadline() }),
    ).toBe("not_terminal");
    expect(row(r.id)).toMatchObject({
      status: "running",
      lockedBy: null,
      error: "db hiccup",
    });
  });

  it("a SUCCEEDED run that stopped on the free-plan item limit fails as apify_plan_limit", async () => {
    // Live shape 2026-10-13: one error row instead of the requested items.
    const r = await seedStartedRun(seedScan());
    apifySim.complete("apifyRun0001", [
      {
        error:
          "Free users are limited to 10 items per run. Please upgrade to a paid plan to scrape more items.",
      },
    ]);
    expect(
      await processApifyRun(str(r.id), { source: "tick", ...deadline() }),
    ).toBe("failed");
    expect(row(r.id)).toMatchObject({
      status: "failed",
      error: "apify_plan_limit",
      apifyStatus: "SUCCEEDED",
      costUsd: 0.01,
    });
    expect(fakeDb.tables.radarScan[0]).toMatchObject({
      runsFailed: 1,
      costUsd: 0.01,
    });
  });

  it("a plan-limited enrichment run keeps every person's attempts", async () => {
    const scan = seedScan("enriching");
    const person = fakeDb.seed("radarPerson", {
      personKey: "id:ACoAAExampleAuthor1",
      linkedinProfileId: "ACoAAExampleAuthor1",
      publicIdentifier: "author-example-1",
      linkedinUrl: "https://www.linkedin.com/in/author-example-1",
      enrichStatus: "pending",
      enrichAttempts: 0,
    });
    const r = seedRun(scan, {
      purpose: "enrich_authors",
      actorName: "harvestapi~linkedin-profile-scraper",
      input: { urls: ["https://www.linkedin.com/in/author-example-1"] },
      repIds: [],
      personIds: [person.id],
    });
    await startRun(str(r.id));
    apifySim.complete("apifyRun0001", [
      { error: "Free users are limited to 10 items per run." },
    ]);
    const sim = apifySim.runs.get("apifyRun0001");
    if (sim) sim.statusMessage = "free user item limit exceeded";
    expect(
      await processApifyRun(str(r.id), { source: "tick", ...deadline() }),
    ).toBe("failed");
    expect(row(r.id)).toMatchObject({
      error: "apify_plan_limit",
      itemCount: 0,
    });
    expect(person).toMatchObject({
      enrichAttempts: 0,
      enrichStatus: "pending",
    });
  });

  it("reclaims a stale processing claim", async () => {
    const r = await seedStartedRun(seedScan());
    apifySim.complete("apifyRun0001", [{ id: "1" }]);
    row(r.id).status = "processing";
    row(r.id).lockedBy = "prc_dead";
    row(r.id).lockedAt = new Date(Date.now() - 60_000);
    expect(
      await processApifyRun(str(r.id), { source: "tick", ...deadline() }),
    ).toBe("not_claimable");
    row(r.id).lockedAt = new Date(Date.now() - 11 * 60_000);
    expect(
      await processApifyRun(str(r.id), { source: "tick", ...deadline() }),
    ).toBe("processed");
  });
});

describe("processApifyRun: roster truncation", () => {
  const EMPLOYEES = "harvestapi~linkedin-company-employees";

  function seedRosterScan(): FakeRow {
    return fakeDb.seed("radarScan", {
      kind: "roster",
      trigger: "cron",
      slotKey: `roster:test:${Math.random()}`,
      status: "running",
    });
  }

  async function startRosterRun(maxItems: number): Promise<FakeRow> {
    const r = seedRun(seedRosterScan(), {
      purpose: "roster_sales",
      actorName: EMPLOYEES,
      input: {
        companies: ["https://www.linkedin.com/company/pinecone-io"],
        functionIds: ["25", "4"],
        maxItems,
      },
      repIds: [],
      maxItems,
    });
    await startRun(str(r.id));
    return r;
  }

  // Production shape (2026-10-13): every item carries the search total.
  function employees(n: number, totalElements: number): JsonValue[] {
    return Array.from({ length: n }, (_, i) => ({
      id: `ACoAAExampleId${String(i).padStart(4, "0")}`,
      firstName: "Jordan",
      lastName: `Example${i}`,
      _meta: { pagination: { pageNumber: 1, totalElements } },
    }));
  }

  it("a SUCCEEDED run capped at 25 of 365 (empty statusMessage) is processed but truncated", async () => {
    const r = await startRosterRun(600);
    apifySim.complete("apifyRun0001", employees(25, 365));
    expect(
      await processApifyRun(str(r.id), { source: "webhook", ...deadline() }),
    ).toBe("processed");
    expect(row(r.id)).toMatchObject({
      status: "processed",
      apifyStatus: "SUCCEEDED",
      error: "apify_plan_limit",
      itemCount: 25,
      totalAvailable: 365,
      costUsd: 0.01,
    });
    // Everyone it returned is still ingested; it is not a failed run.
    expect(m.ingestRosterItems).toHaveBeenCalledTimes(1);
    expect(fakeDb.tables.radarScan[0]).toMatchObject({ runsFailed: 0 });
    // totalElements was evidence enough: the run log is not read.
    expect(apifyMock.getRunLog).not.toHaveBeenCalled();
  });

  it("detects truncation from totalElements even when the count is not the cap", async () => {
    const r = await startRosterRun(600);
    apifySim.complete("apifyRun0001", employees(40, 365));
    await processApifyRun(str(r.id), { source: "tick", ...deadline() });
    expect(row(r.id)).toMatchObject({
      status: "processed",
      error: "roster_truncated",
      itemCount: 40,
      totalAvailable: 365,
    });
  });

  it("a short run with no total reads the run log for the free-plan message", async () => {
    const r = await startRosterRun(200);
    apifySim.complete("apifyRun0001", []);
    apifyMock.getRunLog.mockResolvedValue(
      "2026-10-13T14:00:01.000Z WARN Free users are limited up to 25 items per run.",
    );
    await processApifyRun(str(r.id), { source: "tick", ...deadline() });
    expect(apifyMock.getRunLog).toHaveBeenCalledWith("apifyRun0001", {
      maxChars: 200_000,
    });
    expect(row(r.id)).toMatchObject({
      status: "processed",
      error: "apify_plan_limit",
      itemCount: 0,
    });
  });

  it("a complete roster run is processed clean", async () => {
    const r = await startRosterRun(150);
    apifySim.complete("apifyRun0001", employees(12, 12));
    await processApifyRun(str(r.id), { source: "tick", ...deadline() });
    expect(row(r.id)).toMatchObject({
      status: "processed",
      error: null,
      itemCount: 12,
      totalAvailable: 12,
    });
    // The actor's total proves it complete: no run log read.
    expect(apifyMock.getRunLog).not.toHaveBeenCalled();
  });

  it("25 of a search total of 25 is complete, not the free-plan cap", async () => {
    const r = await startRosterRun(150);
    apifySim.complete("apifyRun0001", employees(25, 25));
    apifyMock.getRunLog.mockResolvedValue(
      "WARN Free users are limited up to 25 items per run.",
    );
    await processApifyRun(str(r.id), { source: "tick", ...deadline() });
    expect(row(r.id)).toMatchObject({
      status: "processed",
      error: null,
      itemCount: 25,
      totalAvailable: 25,
    });
    expect(apifyMock.getRunLog).not.toHaveBeenCalled();
  });

  it("a run that returned all it asked for is complete, log unread", async () => {
    const r = await startRosterRun(25);
    apifySim.complete("apifyRun0001", employees(25, 365));
    await processApifyRun(str(r.id), { source: "tick", ...deadline() });
    expect(row(r.id)).toMatchObject({ status: "processed", error: null });
    expect(apifyMock.getRunLog).not.toHaveBeenCalled();
  });

  it("an unreadable run log leaves a short run without evidence complete", async () => {
    const r = await startRosterRun(200);
    // Items without _meta: no reported total.
    apifySim.complete("apifyRun0001", [{ id: "a" }, { id: "b" }, { id: "c" }]);
    apifyMock.getRunLog.mockRejectedValue(new Error("log down"));
    expect(
      await processApifyRun(str(r.id), { source: "tick", ...deadline() }),
    ).toBe("processed");
    expect(row(r.id)).toMatchObject({ status: "processed", error: null });
  });
});
