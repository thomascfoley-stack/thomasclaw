import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));
vi.mock("~/env", async () => (await import("./testing/harness")).envModule);
vi.mock(
  "./quality-model",
  async () => (await import("./testing/harness")).qualityModelMock,
);
vi.mock(
  "~/server/clients/qstash",
  async () => (await import("./testing/harness")).qstashMock,
);
const m = vi.hoisted(() => ({
  requestRadarTick: vi.fn(),
  publishEscalations: vi.fn(),
  publishCeoLeadUpdates: vi.fn(),
  publishPendingSignals: vi.fn(),
  publishScanNotice: vi.fn(),
}));
vi.mock("./dispatch", () => ({ requestRadarTick: m.requestRadarTick }));
vi.mock("./publish", () => ({
  publishEscalations: m.publishEscalations,
  publishCeoLeadUpdates: m.publishCeoLeadUpdates,
  publishPendingSignals: m.publishPendingSignals,
  publishScanNotice: m.publishScanNotice,
}));

import {
  finalizeActivityScan,
  finalizeRosterScan,
  forceFinalize,
  reclaimStaleFinalize,
} from "./finalize";
import { fakeDb, type FakeRow } from "./testing/fake-db";
import {
  competitorId,
  seedCompetitors,
  seedRep,
  str,
} from "./testing/fixtures";
import { deadline, resetEnv } from "./testing/harness";

let rep: FakeRow;

function finalizingScan(kind = "activity", token = "fin_token"): FakeRow {
  return fakeDb.seed("radarScan", {
    kind,
    trigger: "cron",
    slotKey: `${kind}:test:${Math.random()}`,
    status: "finalizing",
    lockedBy: token,
    lockedAt: new Date(),
    startedAt: new Date(Date.now() - 3_600_000),
  });
}

function run(
  scan: FakeRow,
  purpose: string,
  status: string,
  apifyStatus: string | null,
  repIds: string[] = [],
) {
  return fakeDb.seed("radarApifyRun", {
    scanId: scan.id,
    purpose,
    batchNo: fakeDb.tables.radarApifyRun.length + 1,
    actorName: "harvestapi~linkedin-profile-reactions",
    input: {},
    status,
    apifyStatus,
    repIds,
  });
}

function readySignal(
  scan: FakeRow,
  company: FakeRow,
  data: FakeRow = {},
): FakeRow {
  return fakeDb.seed("radarSignal", {
    repId: rep.id,
    competitorId: competitorId("pinecone"),
    kind: "reaction",
    externalId: `ext_${fakeDb.tables.radarSignal.length}`,
    postUrl: "https://www.linkedin.com/posts/x",
    actionUrl: "https://www.linkedin.com/posts/x",
    actedAt: new Date(Date.now() - 3_600_000),
    authorType: "company",
    companyId: company.id,
    status: "ready",
    readyAt: new Date(Date.now() - 60_000),
    firstSeenScanId: scan.id,
    firstSeenAt: new Date(Date.now() - 60_000),
    ...data,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  fakeDb.reset();
  resetEnv();
  seedCompetitors();
  rep = seedRep({ n: 1, competitorSlug: "pinecone" });
  m.requestRadarTick.mockResolvedValue(true);
  const none = {
    paused: false,
    claimed: 0,
    published: 0,
    released: 0,
    unknown: 0,
  };
  m.publishEscalations.mockResolvedValue(none);
  m.publishCeoLeadUpdates.mockResolvedValue(none);
  m.publishPendingSignals.mockResolvedValue({ ...none, skippedStale: 0 });
});

describe("finalizeActivityScan", () => {
  it("sets monitors per (rep, kind) only for successful runs", async () => {
    const scan = finalizingScan();
    run(scan, "reactions", "processed", "SUCCEEDED", [str(rep.id)]);
    run(scan, "comments", "failed", "TIMED-OUT", [str(rep.id)]);
    await finalizeActivityScan(str(scan.id), "fin_token", deadline());
    expect(
      fakeDb.tables.radarRepMonitor.map((r) => [r.kind, r.monitoredSince]),
    ).toEqual([["reaction", scan.startedAt]]);
    expect(scan).toMatchObject({
      status: "partial",
      runsFailed: 1,
      runsTotal: 2,
      lockedBy: null,
    });
  });

  it("recomputes tiers, then stamps publishableAt = tiersAsOf, then completes", async () => {
    const scan = finalizingScan();
    run(scan, "reactions", "processed", "SUCCEEDED", [str(rep.id)]);
    const company = fakeDb.seed("radarCompany", {
      name: "Example Co",
      universalName: "example-co",
    });
    const fresh = readySignal(scan, company);
    const baseline = readySignal(scan, company, { isBaseline: true });
    fakeDb.seed("radarSignal", {
      repId: rep.id,
      competitorId: competitorId("pinecone"),
      kind: "comment",
      externalId: "ext_excluded",
      postUrl: "https://www.linkedin.com/posts/y",
      actionUrl: "https://www.linkedin.com/posts/y",
      actedAt: new Date(),
      authorType: "person",
      status: "excluded",
      excludedReason: "non_technical_author",
      firstSeenScanId: scan.id,
    });

    await finalizeActivityScan(str(scan.id), "fin_token", deadline());

    expect(scan.status).toBe("completed");
    expect(scan.tiersAsOf).toBeInstanceOf(Date);
    expect(company.tier).toBe("warm");
    expect(company.tierComputedAt).toEqual(scan.tiersAsOf);
    expect(fresh.publishableAt).toEqual(scan.tiersAsOf);
    expect(baseline.publishableAt).toBeNull();
    expect(scan).toMatchObject({ signalsReady: 2, signalsExcluded: 1 });
  });

  it("a failed scan still recomputes tiers and records tiersAsOf", async () => {
    const scan = finalizingScan();
    run(scan, "reactions", "failed", "FAILED", [str(rep.id)]);
    const cooled = fakeDb.seed("radarCompany", {
      name: "Old Co",
      tier: "warm",
    });
    await finalizeActivityScan(str(scan.id), "fin_token", deadline());
    expect(scan.status).toBe("failed");
    expect(scan.tiersAsOf).toBeInstanceOf(Date);
    expect(cooled.tier).toBe("cooled");
    expect(fakeDb.tables.radarRepMonitor).toHaveLength(0);
  });

  it("records Apify's start refusals (plan / usage limit) on the scan", async () => {
    const scan = finalizingScan();
    for (const purpose of ["reactions", "comments"]) {
      run(scan, purpose, "failed", null, [str(rep.id)]).error =
        "apify_plan_limit";
    }
    await finalizeActivityScan(str(scan.id), "fin_token", deadline());
    expect(scan).toMatchObject({
      status: "failed",
      error:
        "apify_plan_limit: Apify refused to start 2 runs (monthly usage limit)",
    });
    expect(scan.tiersAsOf).toBeInstanceOf(Date);
  });

  it("a run that stopped on a plan limit after starting is not a start refusal", async () => {
    const scan = finalizingScan();
    run(scan, "reactions", "processed", "SUCCEEDED", [str(rep.id)]);
    const late = run(scan, "comments", "failed", "SUCCEEDED", [str(rep.id)]);
    late.error = "apify_plan_limit";
    late.apifyRunId = "apify_run_example_1";
    await finalizeActivityScan(str(scan.id), "fin_token", deadline());
    expect(scan).toMatchObject({ status: "partial", error: null });
  });

  it("a stale token cannot complete the scan", async () => {
    const scan = finalizingScan("activity", "fin_new");
    run(scan, "reactions", "processed", "SUCCEEDED");
    await finalizeActivityScan(str(scan.id), "fin_old", deadline());
    expect(scan.status).toBe("finalizing");
    expect(m.requestRadarTick).not.toHaveBeenCalled();
  });

  it("self-dispatches a tick; publishes inline only when the dispatch fails", async () => {
    const a = finalizingScan();
    run(a, "reactions", "processed", "SUCCEEDED");
    await finalizeActivityScan(str(a.id), "fin_token", deadline());
    expect(m.requestRadarTick).toHaveBeenCalledWith({
      delaySec: 0,
      reason: `finalize:${str(a.id)}`,
    });
    expect(m.publishPendingSignals).not.toHaveBeenCalled();

    m.requestRadarTick.mockResolvedValue(false);
    const b = finalizingScan();
    run(b, "reactions", "processed", "SUCCEEDED");
    await finalizeActivityScan(str(b.id), "fin_token", deadline());
    expect(m.publishEscalations).toHaveBeenCalledTimes(1);
    expect(m.publishPendingSignals).toHaveBeenCalledTimes(1);
    expect(m.publishScanNotice).toHaveBeenCalledWith(
      str(b.id),
      expect.any(Object),
    );
    // Escalations, then CEO lead updates, then the digest; a failed send
    // stops the rest.
    expect(m.publishEscalations.mock.invocationCallOrder[0]).toBeLessThan(
      m.publishCeoLeadUpdates.mock.invocationCallOrder[0] ?? 0,
    );
    expect(m.publishCeoLeadUpdates.mock.invocationCallOrder[0]).toBeLessThan(
      m.publishPendingSignals.mock.invocationCallOrder[0] ?? 0,
    );

    m.publishEscalations.mockResolvedValueOnce({
      paused: false,
      claimed: 1,
      published: 0,
      released: 1,
      unknown: 0,
    });
    const c = finalizingScan();
    run(c, "reactions", "processed", "SUCCEEDED");
    await finalizeActivityScan(str(c.id), "fin_token", deadline());
    expect(m.publishPendingSignals).toHaveBeenCalledTimes(1);
    expect(m.publishScanNotice).toHaveBeenCalledTimes(1);
  });
});

describe("finalizeRosterScan", () => {
  it("counts this scan's events and completes", async () => {
    const scan = finalizingScan("roster");
    run(scan, "roster_sales", "processed", "SUCCEEDED");
    run(scan, "roster_leaders", "processed", "SUCCEEDED");
    for (const type of [
      "joined",
      "joined",
      "departed",
      "out_of_scope",
      "role_changed",
    ]) {
      fakeDb.seed("radarRepEvent", {
        repId: rep.id,
        type,
        source: "auto",
        scanId: scan.id,
      });
    }
    fakeDb.seed("radarRepEvent", {
      repId: rep.id,
      type: "joined",
      source: "manual",
      scanId: null,
    });
    await finalizeRosterScan(str(scan.id), "fin_token", deadline());
    expect(scan).toMatchObject({
      status: "completed",
      repsJoined: 2,
      repsDeparted: 1,
      repsOutOfScope: 1,
      tiersAsOf: null,
    });
    expect(m.requestRadarTick).toHaveBeenCalledTimes(1);
  });

  it("a truncated roster run (Apify free-plan cap) makes the scan partial, not completed", async () => {
    const scan = finalizingScan("roster");
    run(scan, "roster_sales", "processed", "SUCCEEDED").error =
      "apify_plan_limit";
    run(scan, "roster_leaders", "processed", "SUCCEEDED");
    await finalizeRosterScan(str(scan.id), "fin_token", deadline());
    expect(scan).toMatchObject({ status: "partial", runsFailed: 0 });
  });
});

describe("finalizeRosterScan plan refusals", () => {
  it("a partly refused roster scan is partial and says how many runs Apify refused", async () => {
    const scan = finalizingScan("roster");
    run(scan, "roster_sales", "processed", "SUCCEEDED");
    run(scan, "roster_leaders", "failed", null).error = "apify_plan_limit";
    await finalizeRosterScan(str(scan.id), "fin_token", deadline());
    expect(scan).toMatchObject({
      status: "partial",
      error:
        "apify_plan_limit: Apify refused to start 1 run (monthly usage limit)",
    });
  });

  it("a clean roster scan keeps a null error", async () => {
    const scan = finalizingScan("roster");
    run(scan, "roster_sales", "processed", "SUCCEEDED");
    await finalizeRosterScan(str(scan.id), "fin_token", deadline());
    expect(scan).toMatchObject({ status: "completed", error: null });
  });
});

describe("reclaim and force", () => {
  it("reclaims a finalizing scan only after 15 minutes", async () => {
    const scan = finalizingScan();
    expect(await reclaimStaleFinalize(str(scan.id), new Date())).toBeNull();
    scan.lockedAt = new Date(Date.now() - 16 * 60_000);
    const token = await reclaimStaleFinalize(str(scan.id), new Date());
    expect(token).toMatch(/^fin_/);
    expect(scan.lockedBy).toBe(token);
  });

  it("forceFinalize fails non-terminal runs as reaped and takes the lock", async () => {
    const scan = fakeDb.seed("radarScan", {
      kind: "activity",
      trigger: "cron",
      slotKey: "activity:force",
      status: "running",
    });
    const live = run(scan, "reactions", "running", "RUNNING");
    const done = run(scan, "comments", "processed", "SUCCEEDED");
    const token = await forceFinalize(str(scan.id), new Date());
    expect(token).toMatch(/^fin_/);
    expect(live).toMatchObject({ status: "failed", error: "reaped" });
    expect(done.status).toBe("processed");
    expect(scan).toMatchObject({ status: "finalizing", lockedBy: token });
  });
});
