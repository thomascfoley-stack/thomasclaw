import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));
vi.mock("~/env", async () => (await import("./testing/harness")).envModule);
vi.mock(
  "./quality-model",
  async () => (await import("./testing/harness")).qualityModelMock,
);

import { rebaselineNewlyMonitoredRoles, scanDaysOf } from "./settings";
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

describe("scanDaysOf", () => {
  it("returns valid days once each, in week order", () => {
    expect(scanDaysOf({ scanDays: ["fri", "mon", "wed", "mon"] })).toEqual([
      "mon",
      "wed",
      "fri",
    ]);
    expect(
      scanDaysOf({
        scanDays: ["sun", "sat", "fri", "thu", "wed", "tue", "mon"],
      }),
    ).toEqual(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
  });

  it("drops unknown codes; falls back to Mon/Wed/Fri rather than never scanning", () => {
    expect(scanDaysOf({ scanDays: ["tue", "funday"] })).toEqual(["tue"]);
    expect(scanDaysOf({ scanDays: [] })).toEqual(["mon", "wed", "fri"]);
    expect(scanDaysOf({ scanDays: ["nope"] })).toEqual(["mon", "wed", "fri"]);
  });
});
