import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApifyModule from "~/server/clients/apify";
import type * as FinalizeModule from "./finalize";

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
} from "./scan";
import { fakeDb } from "./testing/fake-db";
import { repUrl, seedCompetitors, seedRep, str } from "./testing/fixtures";
import { apifyMock, apifySim, resetEnv } from "./testing/harness";

// Wed 07:20 PDT: a default scan day (Mon, Wed, Fri).
const AM = new Date("2026-10-14T14:20:00Z");
// Tue 07:20 PDT: not a default scan day.
const TUE = new Date("2026-10-13T14:20:00Z");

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
      slotKey: "activity:2026-10-14",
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
      now: new Date("2026-10-14T16:00:00Z"),
    });
    expect(dup).toMatchObject({
      status: "skipped",
      reason: "duplicate_slot",
      scanId: str(fakeDb.tables.radarScan[0]?.id),
    });

    // A manual scan while the first is still active.
    const manual = await startActivityScan({
      trigger: "manual",
      now: new Date("2026-10-14T16:00:00Z"),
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
    const friday = new Date("2026-10-16T14:10:00Z");
    const budget = await startActivityScan({ trigger: "cron", now: friday });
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

describe("scan days", () => {
  it.each(["cron", "qstash", "catchup"] as const)(
    "a %s scan on a non-scan day skips cleanly: no scan row, no Apify run",
    async (trigger) => {
      seedRep({ n: 1, competitorSlug: "pinecone" });
      const res = await startActivityScan({ trigger, now: TUE });
      expect(res).toEqual({
        status: "skipped",
        reason: "not_scan_day",
        message:
          "skipped: not a scan day (Tuesday in PT; scheduled scans run Mon, Wed, Fri).",
      });
      expect(fakeDb.tables.radarScan).toHaveLength(0);
      expect(fakeDb.tables.radarApifyRun).toHaveLength(0);
      expect(apifyMock.startActorRun).not.toHaveBeenCalled();
    },
  );

  it("uses the PT weekday: Wed 23:30 PDT is still Wednesday", async () => {
    seedRep({ n: 1, competitorSlug: "pinecone" });
    const res = await startActivityScan({
      trigger: "qstash",
      now: new Date("2026-10-15T06:30:00Z"),
    });
    expect(res).toMatchObject({ status: "started" });
    expect(fakeDb.tables.radarScan[0]?.slotKey).toBe("activity:2026-10-14");
  });

  it("a manual scan runs on any day", async () => {
    seedRep({ n: 1, competitorSlug: "pinecone" });
    const res = await startActivityScan({ trigger: "manual", now: TUE });
    expect(res).toMatchObject({ status: "started" });
  });

  it("all seven days on: Tuesday scans too", async () => {
    fakeDb.seed("radarSettings", {
      scanDays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
    });
    seedRep({ n: 1, competitorSlug: "pinecone" });
    const res = await startActivityScan({ trigger: "cron", now: TUE });
    expect(res).toMatchObject({ status: "started" });
    expect(fakeDb.tables.radarScan[0]?.slotKey).toBe("activity:2026-10-13");
  });

  it("a scan day runs once: later cron, QStash and catch-up calls that day are duplicate_slot", async () => {
    seedRep({ n: 1, competitorSlug: "pinecone" });
    const first = await startActivityScan({ trigger: "cron", now: AM });
    expect(first.status).toBe("started");
    fakeDb.tables.radarScan[0]!.status = "completed";
    const scanId = str(fakeDb.tables.radarScan[0]?.id);

    // Past the 90-minute guard, still the same PT date.
    for (const [trigger, at] of [
      ["qstash", "2026-10-14T16:00:00Z"],
      ["catchup", "2026-10-14T19:00:00Z"],
      ["cron", "2026-10-14T22:30:00Z"],
    ] as const) {
      expect(
        await startActivityScan({ trigger, now: new Date(at) }),
      ).toMatchObject({ status: "skipped", reason: "duplicate_slot", scanId });
    }
    expect(fakeDb.tables.radarScan).toHaveLength(1);
  });

  it("a scan under the old am/pm slot key today counts as today's scan", async () => {
    const legacy = fakeDb.seed("radarScan", {
      kind: "activity",
      trigger: "cron",
      slotKey: "activity:2026-10-14:am",
      status: "completed",
      startedAt: new Date(AM.getTime() - 3 * 3_600_000),
    });
    seedRep({ n: 1, competitorSlug: "pinecone" });
    expect(
      await startActivityScan({ trigger: "catchup", now: AM }),
    ).toMatchObject({
      status: "skipped",
      reason: "duplicate_slot",
      scanId: str(legacy.id),
    });
    expect(fakeDb.tables.radarScan).toHaveLength(1);
  });
});

describe("startRosterScan", () => {
  it("plans the four roster runs over every active competitor", async () => {
    const res = await startRosterScan({
      trigger: "cron",
      now: new Date("2026-10-12T13:10:00Z"),
    });
    // Four queries per active competitor (ten seeded).
    expect(res).toMatchObject({ status: "started", runsPlanned: 40 });
    expect(fakeDb.tables.radarScan[0]?.slotKey).toBe("roster:2026-W42");
    const inputs = JSON.stringify(
      fakeDb.tables.radarApifyRun.map((r) => r.input),
    );
    expect(fakeDb.tables.radarApifyRun[0]?.input).toMatchObject({
      companyBatchMode: "all_at_once",
    });
    expect(inputs).toContain("https://www.linkedin.com/company/pinecone-io");
    expect(fakeDb.tables.radarScan[0]?.competitorIds).toEqual([]);
  });

  it("keeps competitors the table owns and never deactivates them", async () => {
    const vespa = fakeDb.seed("radarCompetitor", {
      slug: "vespa",
      name: "Vespa",
      linkedinUrl: "https://www.linkedin.com/company/vespa-ai",
      linkedinUniversalName: "vespa-ai",
      aliases: ["vespa"],
      source: "manual",
    });
    const res = await startRosterScan({
      trigger: "cron",
      now: new Date("2026-10-12T13:10:00Z"),
    });
    expect(res).toMatchObject({ status: "started", runsPlanned: 44 });
    expect(vespa.active).toBe(true);
    expect(
      JSON.stringify(fakeDb.tables.radarApifyRun.map((r) => r.input)),
    ).toContain("https://www.linkedin.com/company/vespa-ai");
  });

  it("skips the scan when the planned worst case exceeds the roster budget", async () => {
    fakeDb.seed("radarSettings", { rosterBudgetUsd: 10 });
    const res = await startRosterScan({
      trigger: "cron",
      now: new Date("2026-10-12T13:10:00Z"),
    });
    expect(res).toMatchObject({ status: "skipped", reason: "budget_exceeded" });
    expect(res.status === "skipped" && res.message).toContain("roster budget");
    expect(fakeDb.tables.radarApifyRun).toHaveLength(0);
    expect(fakeDb.tables.radarScan[0]?.error).toMatch(/^roster_budget:/);
  });

  it("a scoped scan covers only the given active competitors, records them, and skips the manual spacing", async () => {
    const vespa = fakeDb.seed("radarCompetitor", {
      slug: "vespa",
      name: "Vespa",
      linkedinUrl: "https://www.linkedin.com/company/vespa-ai",
      linkedinUniversalName: "vespa-ai",
      aliases: ["vespa"],
      source: "manual",
    });
    const now = new Date("2026-10-12T13:10:00Z");
    // A roster scan that just finished would make an unscoped manual scan
    // too_soon; the scoped one still runs.
    fakeDb.seed("radarScan", {
      kind: "roster",
      trigger: "manual",
      slotKey: "roster:manual:earlier",
      status: "completed",
      startedAt: new Date(now.getTime() - 5 * 60_000),
      completedAt: new Date(now.getTime() - 60_000),
    });
    const res = await startRosterScan({
      trigger: "manual",
      requestedBy: "thomas@hydradb.com",
      now,
      competitorIds: [str(vespa.id)],
    });
    expect(res).toMatchObject({ status: "started", runsPlanned: 4 });
    const scan = fakeDb.tables.radarScan.find((r) => r.status === "starting");
    expect(scan?.competitorIds).toEqual([vespa.id]);
    const input = JSON.stringify(fakeDb.tables.radarApifyRun[0]?.input);
    expect(input).toContain("vespa-ai");
    expect(input).not.toContain("pinecone-io");

    const paused = fakeDb.seed("radarCompetitor", {
      slug: "paused",
      name: "Paused",
      linkedinUrl: "https://www.linkedin.com/company/paused-co",
      linkedinUniversalName: "paused-co",
      aliases: [],
      active: false,
    });
    expect(
      await startRosterScan({
        trigger: "manual",
        now: new Date(now.getTime() + 3_600_000),
        competitorIds: [str(paused.id)],
      }),
    ).toMatchObject({ status: "skipped", reason: "no_reps" });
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
