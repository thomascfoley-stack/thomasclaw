import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApifyModule from "~/server/clients/apify";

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
  finalizeActivityScan: vi.fn(),
  finalizeRosterScan: vi.fn(),
  selectPersonsToEnrich: vi.fn(),
  selectRecheckCandidates: vi.fn(),
}));
vi.mock("./finalize", () => ({
  finalizeActivityScan: m.finalizeActivityScan,
  finalizeRosterScan: m.finalizeRosterScan,
}));
vi.mock("./enrich", () => ({ selectPersonsToEnrich: m.selectPersonsToEnrich }));
vi.mock("./roster", () => ({
  selectRecheckCandidates: m.selectRecheckCandidates,
}));

import { advanceScan } from "./advance";
import { fakeDb, type FakeRow } from "./testing/fake-db";
import { str } from "./testing/fixtures";
import { apifyMock, apifySim, deadline, resetEnv } from "./testing/harness";

function scan(status: string, kind = "activity"): FakeRow {
  return fakeDb.seed("radarScan", {
    kind,
    trigger: "cron",
    slotKey: `${kind}:test:${Math.random()}`,
    status,
  });
}

function run(s: FakeRow, status: string, purpose = "reactions"): FakeRow {
  return fakeDb.seed("radarApifyRun", {
    scanId: s.id,
    purpose,
    batchNo: fakeDb.tables.radarApifyRun.length + 1,
    actorName: "harvestapi~linkedin-profile-reactions",
    input: {},
    status,
    apifyStatus: status === "processed" ? "SUCCEEDED" : null,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  fakeDb.reset();
  apifySim.reset();
  apifySim.install();
  resetEnv();
  m.selectPersonsToEnrich.mockResolvedValue([]);
  m.selectRecheckCandidates.mockResolvedValue([]);
  m.finalizeActivityScan.mockImplementation(async (id: string) => {
    const row = fakeDb.tables.radarScan.find((s) => s.id === id);
    if (row) row.status = "completed";
  });
  m.finalizeRosterScan.mockImplementation(async (id: string) => {
    const row = fakeDb.tables.radarScan.find((s) => s.id === id);
    if (row) row.status = "completed";
  });
});

describe("advanceScan", () => {
  it("waits while runs are non-terminal", async () => {
    const s = scan("running");
    run(s, "processed");
    run(s, "running");
    expect(await advanceScan(str(s.id), deadline())).toBe("running");
    expect(m.selectPersonsToEnrich).not.toHaveBeenCalled();
  });

  it("a starting scan with pending rows waits; without them it moves on", async () => {
    const s = scan("starting");
    const r = run(s, "pending");
    expect(await advanceScan(str(s.id), deadline())).toBe("starting");
    r.status = "processed";
    expect(await advanceScan(str(s.id), deadline())).toBe("completed");
    expect(m.finalizeActivityScan).toHaveBeenCalledTimes(1);
  });

  it("nothing to enrich → straight to finalize under a lock token", async () => {
    const s = scan("running");
    run(s, "processed");
    m.finalizeActivityScan.mockImplementationOnce(
      async (id: string, token: string) => {
        const row = fakeDb.tables.radarScan.find((x) => x.id === id);
        expect(row).toMatchObject({ status: "finalizing", lockedBy: token });
        expect(token).toMatch(/^fin_/);
      },
    );
    expect(await advanceScan(str(s.id), deadline())).toBe("finalizing");
    expect(m.finalizeActivityScan).toHaveBeenCalledTimes(1);
  });

  it("only one caller wins running → enriching", async () => {
    const s = scan("running");
    run(s, "processed");
    m.selectPersonsToEnrich.mockResolvedValue([
      { id: "p1", url: "https://www.linkedin.com/in/author-example-1" },
    ]);
    await Promise.all([
      advanceScan(str(s.id), deadline()),
      advanceScan(str(s.id), deadline()),
    ]);
    // Both may plan; only the transition winner inserts and starts runs, and
    // the loser never sees "enriching" without them (no early finalize).
    expect(m.finalizeActivityScan).not.toHaveBeenCalled();
    const enrichRuns = fakeDb.tables.radarApifyRun.filter(
      (r) => r.purpose === "enrich_authors",
    );
    expect(enrichRuns).toHaveLength(1);
    expect(enrichRuns[0]).toMatchObject({
      status: "running",
      input: { urls: ["https://www.linkedin.com/in/author-example-1"] },
      personIds: ["p1"],
    });
    expect(apifyMock.startActorRun).toHaveBeenCalledTimes(1);
    expect(s.status).toBe("enriching");
    expect(s.runsTotal).toBe(1);
  });

  it("an enriching scan finalizes once its enrichment runs are terminal", async () => {
    const s = scan("enriching");
    const r = run(s, "running", "enrich_authors");
    expect(await advanceScan(str(s.id), deadline())).toBe("enriching");
    r.status = "failed";
    expect(await advanceScan(str(s.id), deadline())).toBe("completed");
  });

  it("roster scans plan re-check runs from WP2b's candidates", async () => {
    const s = scan("running", "roster");
    run(s, "processed", "roster_sales");
    m.selectRecheckCandidates.mockResolvedValue([
      {
        id: "rep_1",
        linkedinUrl: "https://www.linkedin.com/in/ACwAAExampleRepUrn0001",
      },
    ]);
    expect(await advanceScan(str(s.id), deadline())).toBe("enriching");
    const recheck = fakeDb.tables.radarApifyRun.find(
      (r) => r.purpose === "roster_recheck",
    );
    expect(recheck).toMatchObject({
      repIds: ["rep_1"],
      input: { urls: ["https://www.linkedin.com/in/ACwAAExampleRepUrn0001"] },
    });
    expect(m.selectPersonsToEnrich).not.toHaveBeenCalled();
  });

  it("does nothing for finalizing or terminal scans", async () => {
    expect(await advanceScan(str(scan("finalizing").id), deadline())).toBe(
      "finalizing",
    );
    expect(await advanceScan(str(scan("completed").id), deadline())).toBe(
      "completed",
    );
    expect(await advanceScan("missing", deadline())).toBeNull();
  });
});
