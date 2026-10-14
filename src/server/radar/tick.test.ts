import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApifyModule from "~/server/clients/apify";
import type * as FinalizeModule from "./finalize";
import type * as RunsModule from "./runs";
import type * as PublishModule from "./publish";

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
  reapStaleScans: vi.fn(),
  startActivityScan: vi.fn(),
  startRosterScan: vi.fn(),
  processApifyRun: vi.fn(),
  reconcileStart: vi.fn(),
  startPendingRuns: vi.fn(),
  advanceScan: vi.fn(),
  finalizeActivityScan: vi.fn(),
  finalizeRosterScan: vi.fn(),
  publishEscalations: vi.fn(),
  publishPendingSignals: vi.fn(),
  publishScanNotice: vi.fn(),
  requestRadarTick: vi.fn(),
}));
vi.mock("./scan", () => ({
  reapStaleScans: m.reapStaleScans,
  startActivityScan: m.startActivityScan,
  startRosterScan: m.startRosterScan,
}));
vi.mock("./runs", async (orig) => ({
  ...(await orig<typeof RunsModule>()),
  processApifyRun: m.processApifyRun,
  reconcileStart: m.reconcileStart,
  startPendingRuns: m.startPendingRuns,
}));
vi.mock("./advance", () => ({ advanceScan: m.advanceScan }));
vi.mock("./finalize", async (orig) => ({
  ...(await orig<typeof FinalizeModule>()),
  finalizeActivityScan: m.finalizeActivityScan,
  finalizeRosterScan: m.finalizeRosterScan,
}));
vi.mock("./publish", async (orig) => ({
  ...(await orig<typeof PublishModule>()),
  publishEscalations: m.publishEscalations,
  publishPendingSignals: m.publishPendingSignals,
  publishScanNotice: m.publishScanNotice,
}));
vi.mock("./dispatch", () => ({ requestRadarTick: m.requestRadarTick }));

import { fakeDb, type FakeRow } from "./testing/fake-db";
import { seedSender, str } from "./testing/fixtures";
import {
  apifyMock,
  apifySim,
  deadline,
  qstashMock,
  resetEnv,
} from "./testing/harness";
import { runRadarTick } from "./tick";

const PROD = {
  NODE_ENV: "production" as const,
  NEXT_PUBLIC_APP_URL: "https://radar.example.com",
};
const PUBLISH_OK = {
  paused: false,
  claimed: 0,
  published: 0,
  released: 0,
  unknown: 0,
};

function seedScan(data: FakeRow): FakeRow {
  return fakeDb.seed("radarScan", {
    kind: "activity",
    trigger: "cron",
    slotKey: `activity:test:${Math.random()}`,
    ...data,
  });
}

function seedRun(scan: FakeRow, data: FakeRow): FakeRow {
  return fakeDb.seed("radarApifyRun", {
    scanId: scan.id,
    purpose: "reactions",
    batchNo: fakeDb.tables.radarApifyRun.length + 1,
    actorName: "harvestapi~linkedin-profile-reactions",
    input: {},
    ...data,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  fakeDb.reset();
  apifySim.reset();
  apifySim.install();
  resetEnv();
  qstashMock.isQstashEnabled.mockReturnValue(false);
  m.reapStaleScans.mockResolvedValue([]);
  m.startActivityScan.mockResolvedValue({
    status: "started",
    scanId: "scan_catchup",
    runsPlanned: 2,
  });
  m.startRosterScan.mockResolvedValue({
    status: "started",
    scanId: "scan_roster",
    runsPlanned: 3,
  });
  m.startPendingRuns.mockResolvedValue({ started: 0, failed: 0, unknown: 0 });
  m.processApifyRun.mockResolvedValue("processed");
  m.publishEscalations.mockResolvedValue(PUBLISH_OK);
  m.publishPendingSignals.mockResolvedValue({ ...PUBLISH_OK, skippedStale: 0 });
  m.publishScanNotice.mockResolvedValue("sent");
  m.requestRadarTick.mockResolvedValue(false);
});

describe("catch-up", () => {
  // The day's Vercel cron is 14:00 UTC (07:00 PDT). Wed Oct 14 is a default
  // scan day (Mon, Wed, Fri); Tue Oct 13 is not.
  const late = new Date("2026-10-14T15:20:00Z"); // Wed 08:20 PDT, 80 min after 14:00 UTC
  const early = new Date("2026-10-14T15:10:00Z"); // 70 min after

  it("starts a missed slot for cron/qstash ticks in production, ≥ 75 min after the cron hour", async () => {
    resetEnv(PROD);
    const report = await runRadarTick({
      source: "cron",
      now: late,
      ...deadline(),
    });
    expect(m.startActivityScan).toHaveBeenCalledWith({
      trigger: "catchup",
      now: late,
    });
    expect(report.startedScans).toEqual(["scan_catchup"]);
    expect(m.startPendingRuns).toHaveBeenCalledWith(
      "scan_catchup",
      expect.any(Object),
    );
  });

  it("not before 75 minutes, not after 6 hours", async () => {
    resetEnv(PROD);
    await runRadarTick({ source: "cron", now: early, ...deadline() });
    await runRadarTick({
      source: "qstash",
      now: new Date("2026-10-14T20:30:00Z"),
      ...deadline(),
    });
    expect(m.startActivityScan).not.toHaveBeenCalled();
  });

  it("not for other sources, not with pollAll, not outside production", async () => {
    resetEnv(PROD);
    await runRadarTick({ source: "webhook", now: late, ...deadline() });
    await runRadarTick({ source: "sync", now: late, ...deadline() });
    await runRadarTick({
      source: "cron",
      now: late,
      pollAll: true,
      ...deadline(),
    });
    resetEnv({ NEXT_PUBLIC_APP_URL: PROD.NEXT_PUBLIC_APP_URL });
    await runRadarTick({ source: "cron", now: late, ...deadline() });
    expect(m.startActivityScan).not.toHaveBeenCalled();
  });

  it("not when the slot already has a scan", async () => {
    resetEnv(PROD);
    seedScan({ slotKey: "activity:2026-10-14", status: "completed" });
    await runRadarTick({ source: "cron", now: late, ...deadline() });
    expect(m.startActivityScan).not.toHaveBeenCalled();
  });

  it("not on a non-scan day (PT weekday not in scanDays)", async () => {
    resetEnv(PROD);
    const tuesday = new Date("2026-10-13T15:20:00Z");
    await runRadarTick({ source: "cron", now: tuesday, ...deadline() });
    await runRadarTick({ source: "qstash", now: tuesday, ...deadline() });
    expect(m.startActivityScan).not.toHaveBeenCalled();
    expect(fakeDb.tables.radarScan).toHaveLength(0);
  });

  it("follows the configured scan days", async () => {
    resetEnv(PROD);
    fakeDb.seed("radarSettings", { scanDays: ["tue"] });
    await runRadarTick({ source: "cron", now: late, ...deadline() });
    expect(m.startActivityScan).not.toHaveBeenCalled();
    const tuesday = new Date("2026-10-13T15:20:00Z");
    await runRadarTick({ source: "cron", now: tuesday, ...deadline() });
    expect(m.startActivityScan).toHaveBeenCalledWith({
      trigger: "catchup",
      now: tuesday,
    });
  });

  it("not a second scan the same day: an old am/pm slot scan today counts", async () => {
    resetEnv(PROD);
    seedScan({ slotKey: "activity:2026-10-14:am", status: "completed" });
    await runRadarTick({ source: "cron", now: late, ...deadline() });
    expect(m.startActivityScan).not.toHaveBeenCalled();
  });

  it("starts the weekly roster on Monday after 07:15 PT", async () => {
    resetEnv(PROD);
    await runRadarTick({
      source: "cron",
      now: new Date("2026-10-12T14:20:00Z"),
      ...deadline(),
    });
    expect(m.startRosterScan).toHaveBeenCalledWith({
      trigger: "catchup",
      now: new Date("2026-10-12T14:20:00Z"),
    });
    m.startRosterScan.mockClear();
    await runRadarTick({
      source: "cron",
      now: new Date("2026-10-12T14:10:00Z"),
      ...deadline(),
    });
    expect(m.startRosterScan).not.toHaveBeenCalled();
  });
});

describe("polling", () => {
  it("polls runs older than 2 min not polled in 10 min; pollAll ignores lastPolledAt", async () => {
    const scan = seedScan({ status: "running" });
    const old = new Date(Date.now() - 5 * 60_000);
    // Real simulated runs so getActorRun answers.
    const a = await apifyMock.startActorRun({
      actorName: "harvestapi~linkedin-profile-reactions",
      input: {},
      webhooks: [],
      timeoutSecs: 60,
    });
    const b = await apifyMock.startActorRun({
      actorName: "harvestapi~linkedin-profile-reactions",
      input: {},
      webhooks: [],
      timeoutSecs: 60,
    });
    const c = await apifyMock.startActorRun({
      actorName: "harvestapi~linkedin-profile-reactions",
      input: {},
      webhooks: [],
      timeoutSecs: 60,
    });
    apifySim.complete(a.id, []);
    apifySim.complete(b.id, []);
    const neverPolled = seedRun(scan, {
      status: "running",
      apifyRunId: a.id,
      startedAt: old,
      lastPolledAt: null,
    });
    const justPolled = seedRun(scan, {
      status: "running",
      apifyRunId: b.id,
      startedAt: old,
      lastPolledAt: new Date(),
    });
    const tooYoung = seedRun(scan, {
      status: "running",
      apifyRunId: c.id,
      startedAt: new Date(),
      lastPolledAt: null,
    });

    await runRadarTick({ source: "cron", ...deadline() });
    expect(m.processApifyRun.mock.calls.map(([id]) => String(id))).toEqual([
      neverPolled.id,
    ]);
    expect(neverPolled.apifyStatus).toBe("SUCCEEDED");

    m.processApifyRun.mockClear();
    await runRadarTick({ source: "sync", pollAll: true, ...deadline() });
    expect(m.processApifyRun.mock.calls.map(([id]) => String(id))).toContain(
      justPolled.id,
    );
    expect(
      m.processApifyRun.mock.calls.map(([id]) => String(id)),
    ).not.toContain(tooYoung.id);
  });

  it("a still-running run is only marked polled", async () => {
    const scan = seedScan({ status: "running" });
    const r = await apifyMock.startActorRun({
      actorName: "harvestapi~linkedin-profile-reactions",
      input: {},
      webhooks: [],
      timeoutSecs: 60,
    });
    const row = seedRun(scan, {
      status: "running",
      apifyRunId: r.id,
      startedAt: new Date(Date.now() - 5 * 60_000),
    });
    const report = await runRadarTick({ source: "cron", ...deadline() });
    expect(report.polledRuns).toBe(1);
    expect(row).toMatchObject({ apifyStatus: "RUNNING" });
    expect(row.lastPolledAt).toBeInstanceOf(Date);
    expect(m.processApifyRun).not.toHaveBeenCalled();
  });

  it("reconciles stale starts and reclaims stale processing", async () => {
    const scan = seedScan({ status: "running" });
    const starting = seedRun(scan, {
      status: "starting",
      lockedAt: new Date(Date.now() - 3 * 60_000),
    });
    const processing = seedRun(scan, {
      status: "processing",
      apifyRunId: "staleRun0001",
      lockedAt: new Date(Date.now() - 11 * 60_000),
    });
    await runRadarTick({ source: "cron", ...deadline() });
    expect(m.reconcileStart).toHaveBeenCalledWith(
      starting.id,
      expect.any(Date),
    );
    expect(m.processApifyRun).toHaveBeenCalledWith(
      processing.id,
      expect.objectContaining({ source: "tick" }),
    );
  });
});

describe("scans", () => {
  it("advances active scans, a starting scan only once it is stale", async () => {
    const running = seedScan({ status: "running" });
    seedScan({ kind: "roster", status: "starting", startedAt: new Date() });
    await runRadarTick({ source: "cron", ...deadline() });
    expect(m.advanceScan.mock.calls.map(([id]) => String(id))).toEqual([
      running.id,
    ]);
  });

  it("reclaims a stale finalizer and finalizes under the new token", async () => {
    const finalizing = seedScan({
      kind: "roster",
      status: "finalizing",
      lockedBy: "fin_dead",
      lockedAt: new Date(Date.now() - 20 * 60_000),
    });
    const report = await runRadarTick({ source: "cron", ...deadline() });
    expect(report.reclaimedFinalize).toBe(1);
    expect(finalizing.lockedBy).not.toBe("fin_dead");
    expect(m.finalizeRosterScan).toHaveBeenCalledWith(
      finalizing.id,
      finalizing.lockedBy,
      expect.any(Object),
    );
  });

  it("starts pending rows of any scan", async () => {
    const scan = seedScan({ status: "enriching" });
    seedRun(scan, { status: "pending" });
    await runRadarTick({ source: "webhook", ...deadline() });
    expect(m.startPendingRuns).toHaveBeenCalledWith(
      scan.id,
      expect.any(Object),
    );
  });
});

describe("publishing and re-arm", () => {
  it("skips publishing without a sender", async () => {
    const report = await runRadarTick({ source: "cron", ...deadline() });
    expect(report.publishPaused).toBe(true);
    expect(m.publishPendingSignals).not.toHaveBeenCalled();
  });

  it("publishes escalations, then the digest, then recent unsent notices", async () => {
    seedSender();
    const recent = seedScan({ status: "completed", completedAt: new Date() });
    seedScan({
      status: "completed",
      completedAt: new Date(Date.now() - 49 * 3_600_000),
    });
    seedScan({ status: "running" });
    await runRadarTick({ source: "cron", ...deadline() });
    expect(m.publishEscalations.mock.invocationCallOrder[0]).toBeLessThan(
      m.publishPendingSignals.mock.invocationCallOrder[0] ?? 0,
    );
    expect(m.publishScanNotice.mock.calls.map(([id]) => String(id))).toEqual([
      recent.id,
    ]);
  });

  it("stops publishing for this run after a failed send", async () => {
    seedSender();
    seedScan({ status: "completed", completedAt: new Date() });
    m.publishEscalations.mockResolvedValue({ ...PUBLISH_OK, released: 1 });
    await runRadarTick({ source: "cron", ...deadline() });
    expect(m.publishPendingSignals).not.toHaveBeenCalled();
    expect(m.publishScanNotice).not.toHaveBeenCalled();
  });

  it("re-arms through requestRadarTick (QStash-only) while work remains", async () => {
    seedScan({ status: "running" });
    m.requestRadarTick.mockResolvedValue(true);
    const report = await runRadarTick({
      source: "qstash",
      depth: 1,
      ...deadline(),
    });
    expect(m.requestRadarTick).toHaveBeenCalledWith({
      delaySec: 600,
      reason: "rearm",
      depth: 1,
    });
    expect(report.rearmed).toBe(true);

    m.requestRadarTick.mockClear();
    fakeDb.reset();
    await runRadarTick({ source: "cron", ...deadline() });
    expect(m.requestRadarTick).not.toHaveBeenCalled();
  });

  it("re-arms for unjudged signals when their judge retry is due", async () => {
    m.requestRadarTick.mockResolvedValue(true);
    fakeDb.seed("radarSignal", {
      repId: "rep_x",
      competitorId: "comp_x",
      kind: "reaction",
      externalId: "ext-unjudged",
      postUrl: "https://www.linkedin.com/posts/example-unjudged",
      actionUrl: "https://www.linkedin.com/feed/update/urn:li:activity:1",
      actedAt: new Date(),
      authorType: "person",
      status: "ready",
      qualityVerdict: "unjudged",
      qualityRetryAt: new Date(Date.now() + 2 * 3_600_000),
      firstSeenScanId: "scan_x",
    });
    await runRadarTick({ source: "cron", ...deadline() });
    const calls = m.requestRadarTick.mock.calls as Array<
      [{ delaySec: number; reason: string }]
    >;
    const call = calls.find(([a]) => a.reason === "quality-retry");
    expect(call?.[0].delaySec).toBeGreaterThanOrEqual(7190);
    expect(call?.[0].delaySec).toBeLessThanOrEqual(7200);
  });

  it("respects the deadline", async () => {
    seedSender();
    const scan = seedScan({ status: "running" });
    seedRun(scan, { status: "pending" });
    const report = await runRadarTick({
      source: "cron",
      deadlineAt: Date.now() + 1_000,
    });
    expect(m.startPendingRuns).not.toHaveBeenCalled();
    expect(m.advanceScan).not.toHaveBeenCalled();
    expect(m.publishEscalations).not.toHaveBeenCalled();
    expect(report.published).toBe(0);
  });

  it("does no Apify work when APIFY_TOKEN is unset", async () => {
    resetEnv({ APIFY_TOKEN: undefined });
    const scan = seedScan({ status: "running" });
    seedRun(scan, { status: "pending" });
    await runRadarTick({ source: "cron", ...deadline() });
    expect(m.reapStaleScans).not.toHaveBeenCalled();
    expect(m.startPendingRuns).not.toHaveBeenCalled();
    expect(str(scan.status)).toBe("running");
  });
});
