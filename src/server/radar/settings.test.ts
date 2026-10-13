import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));
vi.mock("~/env", async () => (await import("./testing/harness")).envModule);

import { rebaselineNewlyMonitoredRoles } from "./settings";
import { fakeDb, type FakeRow } from "./testing/fake-db";
import { seedCompetitors, seedRep } from "./testing/fixtures";
import { resetEnv } from "./testing/harness";

// Synthetic fixtures only.

function monitors(rep: FakeRow): FakeRow[] {
  return fakeDb.tables.radarRepMonitor.filter((m) => m.repId === rep.id);
}

beforeEach(() => {
  fakeDb.reset();
  resetEnv();
  seedCompetitors();
});

describe("rebaselineNewlyMonitoredRoles", () => {
  it("resets the baseline of unpinned active reps whose role was switched back on", async () => {
    const sdr = seedRep({
      n: 1,
      competitorSlug: "pinecone",
      role: "sdr_bdr",
      baselineDone: true,
    });
    const pinnedSdr = seedRep({
      n: 2,
      competitorSlug: "pinecone",
      role: "sdr_bdr",
      pinned: true,
      baselineDone: true,
    });
    const ae = seedRep({
      n: 3,
      competitorSlug: "pinecone",
      role: "ae",
      baselineDone: true,
    });
    const departedSdr = seedRep({
      n: 4,
      competitorSlug: "pinecone",
      role: "sdr_bdr",
      status: "departed",
      baselineDone: true,
    });

    const count = await rebaselineNewlyMonitoredRoles(
      ["ae"],
      ["ae", "sdr_bdr"],
    );

    expect(count).toBe(2);
    expect(monitors(sdr).every((m) => m.monitoredSince === null)).toBe(true);
    // Pinned reps were scanned all along; others did not change role state.
    for (const r of [pinnedSdr, ae, departedSdr]) {
      expect(monitors(r).every((m) => m.monitoredSince instanceof Date)).toBe(
        true,
      );
    }
  });

  it("does nothing when no role was switched on", async () => {
    const sdr = seedRep({
      n: 1,
      competitorSlug: "pinecone",
      role: "sdr_bdr",
      baselineDone: true,
    });
    expect(await rebaselineNewlyMonitoredRoles(["ae", "sdr_bdr"], ["ae"])).toBe(
      0,
    );
    expect(monitors(sdr).every((m) => m.monitoredSince instanceof Date)).toBe(
      true,
    );
  });
});
