import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApifyModule from "~/server/clients/apify";
import type * as FinalizeModule from "./finalize";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));
vi.mock("~/env", async () => (await import("./testing/harness")).envModule);
vi.mock("~/server/clients/apify", async (orig) => ({
  ...(await orig<typeof ApifyModule>()),
  ...(await import("./testing/harness")).apifyMock,
}));
vi.mock(
  "~/server/clients/qstash",
  async () => (await import("./testing/harness")).qstashMock,
);
const fin = vi.hoisted(() => ({
  finalizeActivityScan: vi.fn(),
  finalizeRosterScan: vi.fn(),
}));
vi.mock("./finalize", async (orig) => ({
  ...(await orig<typeof FinalizeModule>()),
  finalizeActivityScan: fin.finalizeActivityScan,
  finalizeRosterScan: fin.finalizeRosterScan,
}));

import { RADAR_NOT_CONFIGURED_MESSAGE } from "./runtime";
import {
  reapStaleScans,
  startActivityScan,
  startRosterScan,
  syncCompetitors,
} from "./scan";
import { fakeDb } from "./testing/fake-db";
import { repUrl, seedCompetitors, seedRep, str } from "./testing/fixtures";
import { apifyMock, apifySim, resetEnv } from "./testing/harness";

const AM = new Date("2026-10-13T14:20:00Z"); // 07:20 PDT

beforeEach(() => {
  vi.resetAllMocks();
  fakeDb.reset();
  apifySim.reset();
  apifySim.install();
  resetEnv();
  seedCompetitors();
});

describe("startActivityScan", () => {
  it("fails closed without APIFY_TOKEN", async () => {
    resetEnv({ APIFY_TOKEN: undefined });
    expect(await startActivityScan({ trigger: "cron", now: AM })).toEqual({
      status: "skipped",
      reason: "not_configured",
      message: RADAR_NOT_CONFIGURED_MESSAGE,
    });
    expect(fakeDb.tables.radarScan).toHaveLength(0);
  });

  it("inserts the scan and its run rows for monitored active reps only", async () => {
    seedRep({ n: 1, competitorSlug: "pinecone", role: "ae" });
    seedRep({ n: 2, competitorSlug: "qdrant", role: "sdr_bdr" });
    seedRep({ n: 3, competitorSlug: "qdrant", role: null, pinned: true });
    seedRep({ n: 4, competitorSlug: "qdrant", role: "ae", status: "departed" });
    seedRep({ n: 5, competitorSlug: "qdrant", role: "ae", status: "excluded" });
    fakeDb.seed("radarSettings", { monitoredRoles: ["ae", "ceo_founder"] });

    const res = await startActivityScan({ trigger: "cron", now: AM });

    expect(res).toMatchObject({ status: "started", runsPlanned: 2 });
    const scan = fakeDb.tables.radarScan[0];
    expect(scan).toMatchObject({
      slotKey: "activity:2026-10-13:am",
      status: "starting",
      trigger: "cron",
      repsPlanned: 2,
      runsTotal: 2,
    });
    const profiles = fakeDb.tables.radarApifyRun.map((r) => r.input);
    expect(profiles).toEqual([
      { profiles: [repUrl(3), repUrl(1)], maxItems: 10, postedLimit: "month" },
      { profiles: [repUrl(3), repUrl(1)], maxItems: 10, postedLimit: "month" },
    ]);
    expect(
      fakeDb.tables.radarApifyRun.every(
        (r) => r.status === "pending" && r.isBaseline,
      ),
    ).toBe(true);
  });

  it("P2002 on the slot is duplicate_slot; on the active index it is scan_active", async () => {
    seedRep({ n: 1, competitorSlug: "pinecone" });
    const first = await startActivityScan({ trigger: "cron", now: AM });
    expect(first.status).toBe("started");
    fakeDb.tables.radarScan[0]!.startedAt = new Date(
      AM.getTime() - 2 * 3_600_000,
    );

    // Same slot (Hobby fired late / QStash also fired), past the 90-min guard.
    const dup = await startActivityScan({
      trigger: "qstash",
      now: new Date("2026-10-13T16:00:00Z"),
    });
    expect(dup).toMatchObject({
      status: "skipped",
      reason: "duplicate_slot",
      scanId: str(fakeDb.tables.radarScan[0]?.id),
    });

    // A manual scan while the first is still active.
    const manual = await startActivityScan({
      trigger: "manual",
      now: new Date("2026-10-13T16:00:00Z"),
    });
    expect(manual).toMatchObject({ status: "skipped", reason: "scan_active" });
    expect(fakeDb.tables.radarScan).toHaveLength(1);
  });

  it("writes the scan and run rows in one transaction", async () => {
    seedRep({ n: 1, competitorSlug: "pinecone" });
    const spy = vi
      .spyOn(fakeDb.radarApifyRun, "createMany")
      .mockRejectedValueOnce(new Error("boom"));
    await expect(
      startActivityScan({ trigger: "cron", now: AM }),
    ).rejects.toThrow("boom");
    spy.mockRestore();
    expect(fakeDb.tables.radarScan).toHaveLength(0);
    expect(fakeDb.tables.radarApifyRun).toHaveLength(0);
  });

  it("recently_scanned applies to automatic triggers only; manual gets too_soon", async () => {
    fakeDb.seed("radarScan", {
      kind: "activity",
      trigger: "manual",
      slotKey: "activity:manual:x",
      status: "completed",
      startedAt: new Date(AM.getTime() - 40 * 60_000),
    });
    seedRep({ n: 1, competitorSlug: "pinecone" });
    expect(await startActivityScan({ trigger: "cron", now: AM })).toMatchObject(
      {
        reason: "recently_scanned",
      },
    );
    // 40 minutes is fine for a manual scan…
    expect(
      (await startActivityScan({ trigger: "manual", now: AM })).status,
    ).toBe("started");
    // …but not 10 minutes after the previous one.
    fakeDb.tables.radarScan[1]!.status = "completed";
    expect(
      await startActivityScan({
        trigger: "manual",
        now: new Date(AM.getTime() + 10 * 60_000),
      }),
    ).toMatchObject({ reason: "too_soon" });
  });

  it("budget_exceeded and no_reps write terminal failed rows", async () => {
    const noReps = await startActivityScan({ trigger: "cron", now: AM });
    expect(noReps).toMatchObject({ status: "skipped", reason: "no_reps" });
    expect(fakeDb.tables.radarScan[0]).toMatchObject({
      status: "failed",
      error: "no_reps",
    });
    expect(fakeDb.tables.radarScan[0]?.completedAt).toBeInstanceOf(Date);

    fakeDb.tables.radarScan[0]!.costUsd = 401;
    fakeDb.tables.radarScan[0]!.startedAt = new Date(
      AM.getTime() - 5 * 3_600_000,
    );
    const pm = new Date("2026-10-13T22:10:00Z");
    const budget = await startActivityScan({ trigger: "cron", now: pm });
    expect(budget).toMatchObject({
      status: "skipped",
      reason: "budget_exceeded",
    });
    const row = fakeDb.tables.radarScan[1];
    expect(row?.status).toBe("failed");
    expect(str(row?.error)).toMatch(
      /^budget_exceeded: Apify spend this month \$401\.00 ≥ budget \$400\.00$/,
    );
    expect(fakeDb.tables.radarApifyRun).toHaveLength(0);
  });
});

describe("startRosterScan", () => {
  it("plans the four roster runs over every active competitor", async () => {
    const res = await startRosterScan({
      trigger: "cron",
      now: new Date("2026-10-12T13:10:00Z"),
    });
    expect(res).toMatchObject({ status: "started", runsPlanned: 4 });
    expect(fakeDb.tables.radarScan[0]?.slotKey).toBe("roster:2026-W42");
    const companies = fakeDb.tables.radarApifyRun[0]?.input;
    expect(companies).toMatchObject({ companyBatchMode: "all_at_once" });
    expect(JSON.stringify(companies)).toContain(
      "https://www.linkedin.com/company/pinecone-io",
    );
  });
});

describe("syncCompetitors", () => {
  it("is an idempotent upsert by slug and deactivates removed ones", async () => {
    fakeDb.seed("radarCompetitor", {
      slug: "gone",
      name: "Gone Example",
      linkedinUrl: "https://www.linkedin.com/company/gone-example",
      linkedinUniversalName: "gone-example",
      aliases: [],
    });
    await syncCompetitors();
    await syncCompetitors();
    expect(fakeDb.tables.radarCompetitor).toHaveLength(11);
    expect(
      fakeDb.tables.radarCompetitor.find((c) => c.slug === "gone")?.active,
    ).toBe(false);
  });
});

describe("reapStaleScans", () => {
  function staleScan(hours: number, status = "running") {
    return fakeDb.seed("radarScan", {
      kind: "activity",
      trigger: "cron",
      slotKey: `activity:stale:${hours}`,
      status,
      startedAt: new Date(Date.now() - hours * 3_600_000),
    });
  }

  it("after 4 h aborts live runs (rows stay running for the poll) and fails rows without a run", async () => {
    const scan = staleScan(4.5);
    const live = fakeDb.seed("radarApifyRun", {
      scanId: scan.id,
      purpose: "reactions",
      batchNo: 1,
      actorName: "a",
      input: {},
      status: "running",
      apifyRunId: "liveRun00001",
      apifyStatus: "RUNNING",
      lastPolledAt: new Date(),
    });
    const lost = fakeDb.seed("radarApifyRun", {
      scanId: scan.id,
      purpose: "comments",
      batchNo: 1,
      actorName: "a",
      input: {},
      status: "starting",
    });
    expect(await reapStaleScans(new Date())).toEqual([]);
    expect(apifyMock.abortActorRun).toHaveBeenCalledWith("liveRun00001");
    expect(live).toMatchObject({
      status: "running",
      apifyStatus: "ABORTING",
      lastPolledAt: null,
    });
    expect(lost).toMatchObject({ status: "failed", error: "reaped" });
    expect(scan.status).toBe("running");
  });

  it("after 5 h fails non-terminal runs as reaped and finalizes", async () => {
    const scan = staleScan(5.5, "enriching");
    const live = fakeDb.seed("radarApifyRun", {
      scanId: scan.id,
      purpose: "enrich_authors",
      batchNo: 1,
      actorName: "a",
      input: {},
      status: "running",
      apifyRunId: "liveRun00002",
    });
    const done = fakeDb.seed("radarApifyRun", {
      scanId: scan.id,
      purpose: "reactions",
      batchNo: 1,
      actorName: "a",
      input: {},
      status: "processed",
    });
    expect(await reapStaleScans(new Date())).toEqual([scan.id]);
    expect(live).toMatchObject({ status: "failed", error: "reaped" });
    expect(done.status).toBe("processed");
    expect(scan.status).toBe("finalizing");
    expect(fin.finalizeActivityScan).toHaveBeenCalledWith(
      scan.id,
      scan.lockedBy,
      expect.any(Object),
    );
  });
});
