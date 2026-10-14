import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));
vi.mock("~/env", async () => (await import("./testing/harness")).envModule);
vi.mock(
  "./quality-model",
  async () => (await import("./testing/harness")).qualityModelMock,
);

import { applyProfileEnrichment, selectPersonsToEnrich } from "./enrich";
import { fakeDb, type FakeRow } from "./testing/fake-db";
import { profileItem, seedCompetitors, str } from "./testing/fixtures";
import { resetEnv } from "./testing/harness";

const ctx = {
  scanId: "scan_1",
  runId: "run_1",
  now: new Date("2026-10-13T15:00:00Z"),
};

function seedPerson(n: number, data: FakeRow = {}): FakeRow {
  return fakeDb.seed("radarPerson", {
    personKey: `id:ACoAAExampleAuthor${n}`,
    linkedinProfileId: `ACoAAExampleAuthor${n}`,
    publicIdentifier: `author-example-${n}`,
    linkedinUrl: `https://www.linkedin.com/in/author-example-${n}`,
    headline: "Engineer",
    ...data,
  });
}

function seedPendingSignal(person: FakeRow, scanId = "scan_1"): void {
  fakeDb.seed("radarSignal", {
    repId: "rep_1",
    competitorId: "comp_1",
    kind: "reaction",
    externalId: `ext_${str(person.id)}_${scanId}`,
    postUrl: "https://www.linkedin.com/posts/x",
    actionUrl: "https://www.linkedin.com/posts/x",
    actedAt: new Date(),
    authorType: "person",
    authorPersonId: person.id,
    status: "pending_enrichment",
    firstSeenScanId: scanId,
  });
}

beforeEach(() => {
  fakeDb.reset();
  resetEnv();
  seedCompetitors();
});

describe("selectPersonsToEnrich", () => {
  it("picks pending authors of pending signals, this scan first, never skipped ones", async () => {
    const old = seedPerson(1);
    const fresh = seedPerson(2);
    const skipped = seedPerson(3, { enrichStatus: "skipped" });
    const exhausted = seedPerson(4, { enrichAttempts: 3 });
    seedPendingSignal(old, "scan_0");
    seedPendingSignal(fresh, "scan_1");
    seedPendingSignal(skipped, "scan_1");
    seedPendingSignal(exhausted, "scan_1");
    seedPerson(5); // no pending signal

    const picked = await selectPersonsToEnrich("scan_1", 10);
    expect(picked.map((p) => p.id)).toEqual([fresh.id, old.id]);
    expect(picked[0]?.url).toBe("https://www.linkedin.com/in/author-example-2");
    expect(await selectPersonsToEnrich("scan_1", 1)).toHaveLength(1);
    expect(await selectPersonsToEnrich("scan_1", 0)).toEqual([]);
  });
});

describe("past-employer backfill (signal quality, 4.9)", () => {
  function seedReadySignal(person: FakeRow, data: FakeRow = {}): FakeRow {
    return fakeDb.seed("radarSignal", {
      repId: "rep_1",
      competitorId: "comp_1",
      kind: "reaction",
      externalId: `ext_ready_${str(person.id)}`,
      postUrl: "https://www.linkedin.com/posts/y",
      actionUrl: "https://www.linkedin.com/posts/y",
      actedAt: new Date(Date.now() - 2 * 86_400_000),
      authorType: "person",
      authorPersonId: person.id,
      status: "ready",
      qualityVerdict: "signal",
      qualitySource: "llm",
      firstSeenScanId: "scan_0",
      ...data,
    });
  }

  it("fills spare slots with enriched authors of ready signals whose past employers were never captured", async () => {
    const pending = seedPerson(1);
    seedPendingSignal(pending, "scan_1");
    const legacy = seedPerson(2, {
      enrichStatus: "enriched",
      enrichAttempts: 1,
      enrichedAt: new Date("2026-09-01T00:00:00Z"),
    });
    seedReadySignal(legacy);
    const captured = seedPerson(3, {
      enrichStatus: "enriched",
      pastCompaniesAt: new Date("2026-10-12T00:00:00Z"),
    });
    seedReadySignal(captured);
    const stale = seedPerson(4, { enrichStatus: "enriched" });
    seedReadySignal(stale, { actedAt: new Date(Date.now() - 60 * 86_400_000) });

    expect(
      (await selectPersonsToEnrich("scan_1", 10)).map((p) => p.id),
    ).toEqual([pending.id, legacy.id]);
    // Pending authors first: no spare slot, no backfill.
    expect((await selectPersonsToEnrich("scan_1", 1)).map((p) => p.id)).toEqual(
      [pending.id],
    );
  });

  it("re-enrichment stores past employers and sends the author's ready rows back to the quality stage", async () => {
    const legacy = seedPerson(2, {
      enrichStatus: "enriched",
      enrichAttempts: 1,
      title: "CTO",
    });
    const row = seedReadySignal(legacy);
    const url = "https://www.linkedin.com/in/author-example-2";
    const item = {
      ...(profileItem({
        id: "ACoAAExampleAuthor2",
        slug: "author-example-2",
        originalQuery: url,
        title: "CTO",
        companyName: "NetBird",
        companySlug: "netbird",
      }) as Record<string, unknown>),
      experience: [
        {
          position: "Developer Advocate",
          companyName: "Weaviate",
          companyLinkedinUrl: "https://www.linkedin.com/company/weaviate-io",
          endDate: { text: "Sep 2026" },
        },
      ],
    };
    await applyProfileEnrichment(ctx, {
      personIds: [str(legacy.id)],
      urls: [url],
      items: [item as never],
      runSucceeded: true,
    });
    expect(legacy.pastCompanies).toEqual(["un:weaviate-io"]);
    expect(legacy.pastCompaniesAt).toEqual(ctx.now);
    expect(row).toMatchObject({ status: "ready", qualityVerdict: null });
  });
});

describe("applyProfileEnrichment", () => {
  it("maps items by originalQuery and re-classifies persona and ICP with the title", async () => {
    const p = seedPerson(1, { headline: "Building things" });
    const url = "https://www.linkedin.com/in/author-example-1";
    const res = await applyProfileEnrichment(ctx, {
      personIds: [str(p.id)],
      urls: [url],
      items: [
        profileItem({
          id: "ACoAAExampleAuthor1",
          slug: "author-example-1",
          originalQuery: url,
          title: "VP Engineering",
          companyName: "Example Robotics",
          companySlug: "example-robotics",
          location: "Austin, Texas, United States",
        }),
      ],
      runSucceeded: true,
    });
    expect(res).toEqual({ enriched: 1, noCompany: 0, notFound: 0, merged: 0 });
    const company = fakeDb.tables.radarCompany.find(
      (c) => c.universalName === "example-robotics",
    );
    expect(p).toMatchObject({
      title: "VP Engineering",
      enrichStatus: "enriched",
      companyId: company?.id,
      isTechnical: true,
      isUsLocation: true,
      isIcpBuyer: true,
      icpLevel: "vp",
      enrichAttempts: 1,
      enrichedAt: ctx.now,
    });
  });

  it("matches by exact URL: /in/jsmith never takes /in/jsmith1's profile, and one item serves one person", async () => {
    const short = seedPerson(1, {
      publicIdentifier: "jsmith-example",
      linkedinProfileId: null,
      personKey: "pub:jsmith-example",
    });
    const long = seedPerson(2, {
      publicIdentifier: "jsmith-example1",
      linkedinProfileId: null,
      personKey: "pub:jsmith-example1",
    });
    const shortUrl = "https://www.linkedin.com/in/jsmith-example";
    const longUrl = "https://www.linkedin.com/in/jsmith-example1";
    const res = await applyProfileEnrichment(ctx, {
      personIds: [str(short.id), str(long.id)],
      urls: [shortUrl, longUrl],
      // Only the longer slug's profile came back, listed first.
      items: [
        profileItem({
          id: "ACoAAExampleJsmith1",
          slug: "jsmith-example1",
          originalQuery: longUrl,
          title: "Head of Marketing",
          companyName: "Example Pinecone Rival",
          companySlug: "example-rival",
        }),
      ],
      runSucceeded: true,
    });
    expect(res).toMatchObject({ enriched: 1, notFound: 1 });
    expect(long).toMatchObject({ title: "Head of Marketing" });
    expect(short.title).toBeNull();
    expect(short.companyId).toBeNull();
    expect(short.enrichAttempts).toBe(1);
  });

  it("keeps a founder of an AI company technical after enrichment (website host)", async () => {
    const p = seedPerson(1, {
      headline: "Founder & CEO at Nimbus",
      website: "https://nimbus-example.ai",
      isTechnical: true,
      personaReason: "founder_tech",
    });
    const url = "https://www.linkedin.com/in/author-example-1";
    await applyProfileEnrichment(ctx, {
      personIds: [str(p.id)],
      urls: [url],
      items: [
        profileItem({
          id: "ACoAAExampleAuthor1",
          slug: "author-example-1",
          originalQuery: url,
          title: "Founder & CEO",
          companyName: "Nimbus",
          companySlug: "nimbus-example",
          headline: "Founder & CEO at Nimbus",
        }),
      ],
      runSucceeded: true,
    });
    expect(p).toMatchObject({
      isTechnical: true,
      personaReason: "founder_tech",
      website: "https://nimbus-example.ai",
    });
  });

  it("falls back to publicIdentifier, then profile id", async () => {
    const a = seedPerson(1);
    const b = seedPerson(2);
    await applyProfileEnrichment(ctx, {
      personIds: [str(a.id), str(b.id)],
      urls: [
        "https://www.linkedin.com/in/unmatched-a",
        "https://www.linkedin.com/in/unmatched-b",
      ],
      items: [
        profileItem({
          id: "ACoAAOther",
          slug: "author-example-1",
          originalQuery: "x",
          title: "Data Engineer",
          companyName: "Example A",
          companySlug: "example-a",
        }),
        profileItem({
          id: "ACoAAExampleAuthor2",
          slug: "someone-else",
          originalQuery: "y",
          title: "SRE",
          companyName: "Example B",
          companySlug: "example-b",
        }),
      ],
      runSucceeded: true,
    });
    expect(a.enrichStatus).toBe("enriched");
    expect(b.enrichStatus).toBe("enriched");
  });

  it("keys a search-URL company by name", async () => {
    const p = seedPerson(1);
    const url = "https://www.linkedin.com/in/author-example-1";
    await applyProfileEnrichment(ctx, {
      personIds: [str(p.id)],
      urls: [url],
      items: [
        profileItem({
          id: "ACoAAExampleAuthor1",
          slug: "author-example-1",
          originalQuery: url,
          title: "CTO",
          companyName: "Example Stealth Startup",
          companySearch: true,
        }),
      ],
      runSucceeded: true,
    });
    const company = fakeDb.tables.radarCompany.find(
      (c) => c.id === p.companyId,
    );
    expect(company).toMatchObject({
      nameKey: "example stealth startup",
      universalName: null,
    });
  });

  it("no current position → no_company", async () => {
    const p = seedPerson(1);
    const url = "https://www.linkedin.com/in/author-example-1";
    const res = await applyProfileEnrichment(ctx, {
      personIds: [str(p.id)],
      urls: [url],
      items: [
        profileItem({
          id: "ACoAAExampleAuthor1",
          slug: "author-example-1",
          originalQuery: url,
          title: null,
          companyName: null,
        }),
      ],
      runSucceeded: true,
    });
    expect(res.noCompany).toBe(1);
    expect(p.enrichStatus).toBe("no_company");
  });

  it("merges a pub: author into the id-keyed row of the same profile", async () => {
    const keyed = seedPerson(1);
    const pub = fakeDb.seed("radarPerson", {
      personKey: "pub:author-example-1b",
      publicIdentifier: "author-example-1b",
      linkedinUrl: "https://www.linkedin.com/in/author-example-1b",
    });
    seedPendingSignal(pub);
    const url = "https://www.linkedin.com/in/author-example-1b";
    const res = await applyProfileEnrichment(ctx, {
      personIds: [str(pub.id)],
      urls: [url],
      items: [
        profileItem({
          id: "ACoAAExampleAuthor1",
          slug: "author-example-1b",
          originalQuery: url,
          title: "ML Engineer",
          companyName: "Example C",
          companySlug: "example-c",
        }),
      ],
      runSucceeded: true,
    });
    expect(res.merged).toBe(1);
    expect(fakeDb.tables.radarPerson.map((p) => p.id)).toEqual([keyed.id]);
    expect(fakeDb.tables.radarSignal[0]?.authorPersonId).toBe(keyed.id);
    expect(keyed.enrichStatus).toBe("enriched");
  });

  it("counts attempts for missing profiles: not_found after a successful run, failed after a failed one", async () => {
    const a = seedPerson(1, { enrichAttempts: 2 });
    const b = seedPerson(2, { enrichAttempts: 2 });
    const c = seedPerson(3);
    await applyProfileEnrichment(ctx, {
      personIds: [str(a.id), str(c.id)],
      urls: ["u1", "u3"],
      items: [],
      runSucceeded: true,
    });
    await applyProfileEnrichment(ctx, {
      personIds: [str(b.id)],
      urls: ["u2"],
      items: [],
      runSucceeded: false,
    });
    expect(a).toMatchObject({ enrichAttempts: 3, enrichStatus: "not_found" });
    expect(b).toMatchObject({ enrichAttempts: 3, enrichStatus: "failed" });
    expect(c).toMatchObject({ enrichAttempts: 1, enrichStatus: "pending" });
  });

  it("a plan-limited run applies what it returned and keeps the others' attempts", async () => {
    const a = seedPerson(1, { enrichAttempts: 2 });
    const b = seedPerson(2, { enrichAttempts: 2 });
    const url = "https://www.linkedin.com/in/author-example-1";
    const res = await applyProfileEnrichment(ctx, {
      personIds: [str(a.id), str(b.id)],
      urls: [url, "https://www.linkedin.com/in/author-example-2"],
      items: [
        profileItem({
          id: "ACoAAExampleAuthor1",
          slug: "author-example-1",
          originalQuery: url,
          title: "Data Engineer",
          companyName: "Example D",
          companySlug: "example-d",
        }),
      ],
      runSucceeded: false,
      planLimited: true,
    });
    expect(res).toMatchObject({ enriched: 1, notFound: 0 });
    expect(a.enrichStatus).toBe("enriched");
    expect(b).toMatchObject({ enrichAttempts: 2, enrichStatus: "pending" });
  });
});
