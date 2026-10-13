import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApifyModule from "~/server/clients/apify";
import type * as NextServer from "next/server";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("~/server/radar/testing/fake-db")).fakeDb,
}));
vi.mock(
  "~/env",
  async () => (await import("~/server/radar/testing/harness")).envModule,
);
vi.mock("~/server/clients/apify", async (orig) => ({
  ...(await orig<typeof ApifyModule>()),
  ...(await import("~/server/radar/testing/harness")).apifyMock,
}));
vi.mock(
  "~/server/clients/qstash",
  async () => (await import("~/server/radar/testing/harness")).qstashMock,
);
const deferred = vi.hoisted(() => ({ fns: [] as Array<() => Promise<void>> }));
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof NextServer>()),
  after: (fn: () => Promise<void>) => {
    deferred.fns.push(fn);
  },
}));

import { fakeDb } from "~/server/radar/testing/fake-db";
import { seedCompetitors, seedRep } from "~/server/radar/testing/fixtures";
import {
  apifyMock,
  apifySim,
  qstashMock,
  resetEnv,
} from "~/server/radar/testing/harness";
import { GET } from "./route";

// The Vercel Cron GET (0 14 * * * UTC) on scan days and other days. Synthetic
// fixtures only.

function cronRequest(): Request {
  return new Request("https://radar.example.com/api/radar/scan", {
    headers: { authorization: "Bearer cron_test_secret" },
  });
}

async function runDeferred(): Promise<void> {
  const fns = deferred.fns.splice(0);
  for (const fn of fns) await fn();
}

beforeEach(() => {
  vi.resetAllMocks();
  fakeDb.reset();
  apifySim.reset();
  apifySim.install();
  resetEnv();
  qstashMock.isQstashEnabled.mockReturnValue(false);
  deferred.fns = [];
  seedCompetitors();
  seedRep({ n: 1, competitorSlug: "pinecone" });
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GET /api/radar/scan (Vercel Cron)", () => {
  it("on a non-scan day: 200 'skipped: not a scan day', no scan row, no Apify run", async () => {
    vi.setSystemTime(new Date("2026-10-13T14:20:00Z")); // Tue 07:20 PDT

    const res = await GET(cronRequest());
    await runDeferred();

    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    expect(body).toMatchObject({ status: "skipped", reason: "not_scan_day" });
    expect(JSON.stringify(body)).toContain(
      '"message":"skipped: not a scan day',
    );
    expect(fakeDb.tables.radarScan).toHaveLength(0);
    expect(fakeDb.tables.radarApifyRun).toHaveLength(0);
    expect(apifyMock.startActorRun).not.toHaveBeenCalled();
  });

  it("on a scan day: starts one scan; a second hit the same day is a skip", async () => {
    vi.setSystemTime(new Date("2026-10-14T14:20:00Z")); // Wed 07:20 PDT

    const first = await GET(cronRequest());
    expect(await first.json()).toMatchObject({ status: "started" });
    await runDeferred();
    expect(fakeDb.tables.radarScan).toHaveLength(1);
    expect(fakeDb.tables.radarScan[0]?.slotKey).toBe("activity:2026-10-14");
    expect(apifyMock.startActorRun).toHaveBeenCalled();

    vi.setSystemTime(new Date("2026-10-14T22:20:00Z")); // Wed 15:20 PDT
    const second = await GET(cronRequest());
    expect(await second.json()).toMatchObject({ status: "skipped" });
    expect(fakeDb.tables.radarScan).toHaveLength(1);
  });
});
