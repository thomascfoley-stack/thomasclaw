import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));
vi.mock("~/env", async () => (await import("./testing/harness")).envModule);

type Source = { id: string; title: string; text: string };
type Outcome = { id: string; status: "queued" | "failed"; error?: string };
const NO_RESULT = "no result";
const hydra = vi.hoisted(() => ({
  configured: true,
  ingest:
    vi.fn<(a: { collection: string; sources: Source[] }) => Promise<Outcome[]>>(),
}));
vi.mock("~/server/clients/hydradb", () => ({
  HYDRA_MAX_DOCUMENT_BATCH: 2,
  HYDRA_NO_RESULT_ERROR: "no result",
  isHydraConfigured: () => hydra.configured,
  hydraRadarCollection: () => "test_radar",
  hydraIngestTextDocumentBatch: hydra.ingest,
}));

import type { Prisma } from "~/generated/prisma/client";
import { fakeDb } from "./testing/fake-db";
import { parseCursors, syncRadarToHydra } from "./hydra-sync";

// The mirror (docs/competitor-radar.md 10): every row once, by watermark,
// resumable across invocations, never re-sending what HydraDB confirmed and
// never skipping what it did not.

const t0 = new Date("2026-10-20T10:00:00Z");
// The fake client stamps updatedAt itself; seeds only fix insertion order.
const later = new Date("2026-10-20T11:00:00Z");
const deadline = () => ({ deadlineAt: Date.now() + 60_000 });

function accept(a: { sources: Source[] }): Promise<Outcome[]> {
  return Promise.resolve(
    a.sources.map((s) => ({ id: s.id, status: "queued" as const })),
  );
}

async function settings() {
  const row = await fakeDb.radarSettings.findUnique({
    where: { id: "singleton" },
  });
  return row as (typeof row & { hydraSyncCursors: Prisma.JsonValue }) | null;
}

beforeEach(() => {
  fakeDb.reset();
  vi.clearAllMocks();
  hydra.configured = true;
  hydra.ingest.mockImplementation(accept);
  fakeDb.seed("radarCompetitor", {
    id: "comp_1",
    slug: "pinecone",
    name: "Pinecone",
    linkedinUrl: "https://www.linkedin.com/company/pinecone-io",
    linkedinUniversalName: "pinecone-io",
    updatedAt: t0,
  });
  fakeDb.seed("radarCompany", {
    id: "company_1",
    name: "Acme Example",
    updatedAt: t0,
  });
  fakeDb.seed("radarCompany", {
    id: "company_2",
    name: "Beta Corp",
    updatedAt: t0,
  });
  fakeDb.seed("radarCompany", {
    id: "company_3",
    name: "Gamma Inc",
    updatedAt: later,
  });
});

describe("syncRadarToHydra", () => {
  it("does nothing without HydraDB", async () => {
    hydra.configured = false;
    const r = await syncRadarToHydra(deadline());
    expect(r.skipped).toBe("not_configured");
    expect(hydra.ingest).not.toHaveBeenCalled();
  });

  it("ingests every row in batches, advances the cursors and marks completion", async () => {
    const r = await syncRadarToHydra({ ...deadline(), now: later });
    expect(r).toMatchObject({ ingested: 4, rejected: 0, remaining: false, skipped: null, error: null });
    // 1 competitor (one batch) + 3 companies in batches of 2.
    expect(hydra.ingest).toHaveBeenCalledTimes(3);
    const ids = hydra.ingest.mock.calls.flatMap((c) => c[0].sources.map((s) => s.id));
    expect(ids).toEqual([
      "radar_competitor_comp_1",
      "radar_company_company_1",
      "radar_company_company_2",
      "radar_company_company_3",
    ]);
    expect(hydra.ingest.mock.calls[0]![0].collection).toBe("test_radar");

    const row = await settings();
    expect(row?.hydraSyncedAt).toEqual(later);
    expect(row?.hydraSyncLockedBy).toBeNull();
    const cursors = parseCursors(row!.hydraSyncCursors);
    const [company3, comp1] = await Promise.all([
      fakeDb.radarCompany.findUnique({ where: { id: "company_3" } }),
      fakeDb.radarCompetitor.findUnique({ where: { id: "comp_1" } }),
    ]);
    expect(cursors.company).toEqual({
      at: (company3!.updatedAt as Date).toISOString(),
      id: "company_3",
    });
    expect(cursors.competitor).toEqual({
      at: (comp1!.updatedAt as Date).toISOString(),
      id: "comp_1",
    });

    // A second pass sends nothing: everything is behind the watermark.
    hydra.ingest.mockClear();
    await syncRadarToHydra(deadline());
    expect(hydra.ingest).not.toHaveBeenCalled();
  });

  it("re-sends only rows changed since the last pass", async () => {
    await syncRadarToHydra(deadline());
    hydra.ingest.mockClear();
    // The fake client stamps updatedAt with its own clock: make sure the
    // change lands in a later millisecond than the seed.
    await new Promise((r) => setTimeout(r, 5));
    await fakeDb.radarCompany.update({
      where: { id: "company_1" },
      data: { tier: "hot", updatedAt: new Date("2026-10-21T00:00:00Z") },
    });
    const r = await syncRadarToHydra(deadline());
    expect(r.ingested).toBe(1);
    expect(hydra.ingest.mock.calls[0]![0].sources[0]!.id).toBe(
      "radar_company_company_1",
    );
  });

  it("stops at the first unconfirmed row and retries it next time", async () => {
    hydra.ingest.mockImplementation((a) =>
      Promise.resolve(
        a.sources.map((s) =>
          s.id === "radar_company_company_2"
            ? { id: s.id, status: "failed" as const, error: NO_RESULT }
            : { id: s.id, status: "queued" as const },
        ),
      ),
    );
    const r = await syncRadarToHydra(deadline());
    expect(r.remaining).toBe(true);
    expect(r.error).toContain("did not confirm 1 company row");
    const row = await settings();
    expect(row?.hydraSyncedAt).toBeNull();
    expect(row?.hydraSyncError).toContain("did not confirm");
    const company1 = await fakeDb.radarCompany.findUnique({
      where: { id: "company_1" },
    });
    expect(parseCursors(row!.hydraSyncCursors).company).toEqual({
      at: (company1!.updatedAt as Date).toISOString(),
      id: "company_1",
    });

    hydra.ingest.mockImplementation(accept);
    hydra.ingest.mockClear();
    const again = await syncRadarToHydra(deadline());
    expect(again.remaining).toBe(false);
    const ids = hydra.ingest.mock.calls.flatMap((c) => c[0].sources.map((s) => s.id));
    expect(ids).toEqual(["radar_company_company_2", "radar_company_company_3"]);
    expect((await settings())?.hydraSyncError).toBeNull();
  });

  it("skips rows HydraDB rejected instead of resending them forever", async () => {
    hydra.ingest.mockImplementation((a) =>
      Promise.resolve(
        a.sources.map((s) =>
          s.id === "radar_company_company_1"
            ? { id: s.id, status: "failed" as const, error: "too long" }
            : { id: s.id, status: "queued" as const },
        ),
      ),
    );
    const r = await syncRadarToHydra(deadline());
    expect(r).toMatchObject({ ingested: 3, rejected: 1, remaining: false });
    hydra.ingest.mockClear();
    await syncRadarToHydra(deadline());
    expect(hydra.ingest).not.toHaveBeenCalled();
  });

  it("runs out of time with the lease released and the rest left for next time", async () => {
    const r = await syncRadarToHydra({ deadlineAt: Date.now() - 1 });
    expect(r).toMatchObject({ ingested: 0, remaining: true, error: null });
    expect((await settings())?.hydraSyncLockedBy).toBeNull();
  });

  it("refuses to run while another pass holds the lease", async () => {
    await fakeDb.radarSettings.upsert({
      where: { id: "singleton" },
      create: { hydraSyncLockedAt: new Date(), hydraSyncLockedBy: "hsy_other" },
      update: { hydraSyncLockedAt: new Date(), hydraSyncLockedBy: "hsy_other" },
    });
    const r = await syncRadarToHydra(deadline());
    expect(r.skipped).toBe("locked");
    expect(hydra.ingest).not.toHaveBeenCalled();
  });

  it("takes over a lease that expired", async () => {
    await fakeDb.radarSettings.upsert({
      where: { id: "singleton" },
      create: {
        hydraSyncLockedAt: new Date(Date.now() - 11 * 60_000),
        hydraSyncLockedBy: "hsy_dead",
      },
      update: {
        hydraSyncLockedAt: new Date(Date.now() - 11 * 60_000),
        hydraSyncLockedBy: "hsy_dead",
      },
    });
    const r = await syncRadarToHydra(deadline());
    expect(r.skipped).toBeNull();
    expect(r.ingested).toBe(4);
  });
});
