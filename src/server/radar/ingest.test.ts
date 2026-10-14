import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ConfigModule from "./config";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));
vi.mock("~/env", async () => (await import("./testing/harness")).envModule);
vi.mock(
  "./quality-model",
  async () => (await import("./testing/harness")).qualityModelMock,
);
// Most cases below use a company page as a convenient "ready" author, so
// this file turns countCompanyPagePosts on; the person-posts-only default
// has its own case ("company-page posts are excluded by default").
const signalRules = vi.hoisted(() => ({ countCompanyPagePosts: true }));
vi.mock("./config", async (orig) => ({
  ...(await orig<typeof ConfigModule>()),
  RADAR_SIGNAL_RULES: signalRules,
}));

import {
  ingestActivityItems,
  loadCompetitorMatchers,
  markRepMonitorsSucceeded,
  resolvePendingSignals,
  upsertCompanies,
} from "./ingest";
import { fakeDb, type FakeRow } from "./testing/fake-db";
import {
  commentItem,
  companyAuthor,
  competitorId,
  personAuthor,
  reactionItem,
  repUrl,
  seedCompetitors,
  seedRep,
  str,
} from "./testing/fixtures";
import { resetEnv } from "./testing/harness";
import type { JsonValue } from "./types";

const ctx = (scanId = "scan_1", runId = "run_1") => ({
  scanId,
  runId,
  now: new Date(),
});
const EXAMPLE_CO = companyAuthor("example-co-labs", "Example Co Labs");

let rep: FakeRow;

async function ingest(
  items: JsonValue[],
  o: {
    purpose?: "reactions" | "comments";
    isBaseline?: boolean;
    scanId?: string;
    repIds?: string[];
  } = {},
) {
  return ingestActivityItems(ctx(o.scanId), {
    purpose: o.purpose ?? "reactions",
    repIds: o.repIds ?? [str(rep.id)],
    items,
    isBaseline: o.isBaseline ?? false,
  });
}

beforeEach(() => {
  signalRules.countCompanyPagePosts = true;
  fakeDb.reset();
  resetEnv();
  seedCompetitors();
  rep = seedRep({ n: 1, competitorSlug: "pinecone" });
});

describe("ingestActivityItems", () => {
  it("dedupes across scans: the second ingest of the same items inserts 0", async () => {
    const items = [
      reactionItem({
        id: "7100000000000000001",
        profile: repUrl(1),
        author: EXAMPLE_CO,
      }),
      reactionItem({
        id: "7100000000000000002",
        profile: repUrl(1),
        author: EXAMPLE_CO,
      }),
    ];
    const first = await ingest(items, { scanId: "scan_1" });
    expect(first.inserted).toBe(2);
    expect(first.insertedByStatus.ready).toBe(2);

    const second = await ingest(
      [
        ...items,
        reactionItem({
          id: "7100000000000000003",
          profile: repUrl(1),
          author: EXAMPLE_CO,
        }),
      ],
      { scanId: "scan_2" },
    );
    expect(second.inserted).toBe(1);
    expect(fakeDb.tables.radarSignal).toHaveLength(3);
    const third = fakeDb.tables.radarSignal.find(
      (s) => s.externalId === "7100000000000000003",
    );
    expect(third?.firstSeenScanId).toBe("scan_2");
  });

  it("two reactions by one rep on one post (post and comment) are two signals", async () => {
    const res = await ingest([
      reactionItem({
        id: "7100000000000000011",
        postId: "8100000000000000001",
        profile: repUrl(1),
        author: EXAMPLE_CO,
      }),
      reactionItem({
        id: "7100000000000000012",
        postId: "8100000000000000001",
        profile: repUrl(1),
        author: EXAMPLE_CO,
        action: "Rep Example found Someone's comment on this funny",
      }),
    ]);
    expect(res.inserted).toBe(2);
    const targets = fakeDb.tables.radarSignal.map((s) => [
      s.reactionType,
      s.reactionTarget,
    ]);
    expect(targets).toEqual([
      ["like", "post"],
      ["funny", "comment"],
    ]);
  });

  it("maps items by the exact query.profile, then the normalized URL; others are unmapped", async () => {
    const res = await ingest([
      reactionItem({
        id: "7100000000000000021",
        profile: repUrl(1),
        author: EXAMPLE_CO,
      }),
      reactionItem({
        id: "7100000000000000022",
        profile: `${repUrl(1)}/?trk=x`,
        author: EXAMPLE_CO,
      }),
      reactionItem({
        id: "7100000000000000023",
        profile: repUrl(99),
        author: EXAMPLE_CO,
      }),
    ]);
    expect(res.inserted).toBe(2);
    expect(res.skipped).toEqual({ unmapped: 1 });
    expect(fakeDb.tables.radarSignal.every((s) => s.repId === rep.id)).toBe(
      true,
    );
  });

  it("learns the rep's vanity URL and profile id from its own items", async () => {
    await ingest([
      reactionItem({
        id: "7100000000000000031",
        profile: repUrl(1),
        author: EXAMPLE_CO,
        actorSlug: "rep-example-0001",
      }),
    ]);
    expect(rep.vanityUrl).toBe("https://www.linkedin.com/in/rep-example-0001");
    expect(rep.linkedinProfileId).toBe("ACoAAActorrepexample0001");
  });

  it("does not learn a vanity URL another rep already uses", async () => {
    const other = seedRep({ n: 2, competitorSlug: "pinecone" });
    other.vanityUrl = "https://www.linkedin.com/in/rep-example-0001";
    await ingest([
      reactionItem({
        id: "7100000000000000032",
        profile: repUrl(1),
        author: EXAMPLE_CO,
        actorSlug: "rep-example-0001",
      }),
    ]);
    expect(rep.vanityUrl).toBeNull();
  });

  it("a headline-excluded new author is skipped for enrichment and the signal is excluded", async () => {
    const res = await ingest([
      reactionItem({
        id: "7100000000000000041",
        profile: repUrl(1),
        author: personAuthor(1, "VP Marketing at Example Co"),
      }),
      reactionItem({
        id: "7100000000000000042",
        profile: repUrl(1),
        author: personAuthor(2, "Senior Data Engineer at Example Co"),
      }),
    ]);
    expect(res.insertedByStatus).toEqual({
      pending_enrichment: 1,
      ready: 0,
      excluded: 1,
    });
    const marketer = fakeDb.tables.radarPerson.find(
      (p) => p.personKey === "id:ACoAAExampleAuthor0001",
    );
    expect(marketer).toMatchObject({
      enrichStatus: "skipped",
      isTechnical: false,
    });
    const engineer = fakeDb.tables.radarPerson.find(
      (p) => p.personKey === "id:ACoAAExampleAuthor0002",
    );
    expect(engineer).toMatchObject({
      enrichStatus: "pending",
      isTechnical: true,
    });
    const excluded = fakeDb.tables.radarSignal.find(
      (s) => s.externalId === "7100000000000000041",
    );
    expect(excluded).toMatchObject({
      status: "excluded",
      excludedReason: "non_technical_author",
    });
  });

  it("stores the post author's website on the person (founder rule after enrichment)", async () => {
    const founder = {
      ...personAuthor(7, "Founder & CEO at Nimbus"),
      website: "https://nimbus-example.ai",
    };
    await ingest([
      reactionItem({
        id: "7100000000000000071",
        profile: repUrl(1),
        author: founder,
      }),
    ]);
    const person = fakeDb.tables.radarPerson[0];
    expect(person).toMatchObject({
      website: "https://nimbus-example.ai",
      isTechnical: true,
      personaReason: "founder_tech",
    });
  });

  it("excludes activity from before a re-activated rep rejoined (before_rep_joined)", async () => {
    const joined = new Date(Date.now() - 2 * 86_400_000);
    rep.signalsFromAt = joined;
    const res = await ingest([
      reactionItem({
        id: "7100000000000000081",
        profile: repUrl(1),
        author: EXAMPLE_CO,
        actedAt: new Date(joined.getTime() - 86_400_000),
      }),
      reactionItem({
        id: "7100000000000000082",
        profile: repUrl(1),
        author: EXAMPLE_CO,
        actedAt: new Date(joined.getTime() + 3_600_000),
      }),
    ]);
    expect(res.insertedByStatus).toMatchObject({ ready: 1, excluded: 1 });
    const before = fakeDb.tables.radarSignal.find(
      (s) => s.externalId === "7100000000000000081",
    );
    expect(before).toMatchObject({
      status: "excluded",
      excludedReason: "before_rep_joined",
    });
  });

  it("takes the baseline flag from the run", async () => {
    const res = await ingest(
      [
        commentItem({
          id: "7200000000000000001",
          profile: repUrl(1),
          author: EXAMPLE_CO,
        }),
      ],
      { purpose: "comments", isBaseline: true },
    );
    expect(res.insertedBaseline).toBe(1);
    expect(fakeDb.tables.radarSignal[0]).toMatchObject({
      kind: "comment",
      isBaseline: true,
      commentText: "Synthetic comment: great write-up.",
    });
  });

  it("company-page posts are excluded by default (person posts only)", async () => {
    signalRules.countCompanyPagePosts = false;
    const res = await ingest([
      reactionItem({
        id: "7100000000000000091",
        profile: repUrl(1),
        author: EXAMPLE_CO,
      }),
      reactionItem({
        id: "7100000000000000092",
        profile: repUrl(1),
        author: companyAuthor("weaviate-io", "Weaviate"),
      }),
    ]);
    expect(res.insertedByStatus).toEqual({
      pending_enrichment: 0,
      ready: 0,
      excluded: 2,
    });
    expect(fakeDb.tables.radarSignal.map((s) => s.excludedReason)).toEqual([
      "company_page_post",
      "company_page_post",
    ]);
    expect(
      fakeDb.tables.radarSignal.every((s) => s.authorType === "company"),
    ).toBe(true);
  });

  it("excludes a competitor's company page (own employer = colleague)", async () => {
    await ingest([
      reactionItem({
        id: "7100000000000000051",
        profile: repUrl(1),
        author: companyAuthor("pinecone-io", "Pinecone"),
      }),
      reactionItem({
        id: "7100000000000000052",
        profile: repUrl(1),
        author: companyAuthor("weaviate-io", "Weaviate"),
      }),
    ]);
    const reasons = fakeDb.tables.radarSignal.map((s) => s.excludedReason);
    expect(reasons).toEqual(["colleague", "author_at_competitor"]);
  });

  it("stores only sanitised URLs and skips items without a usable post URL", async () => {
    const good = reactionItem({
      id: "7100000000000000061",
      profile: repUrl(1),
      author: EXAMPLE_CO,
    });
    const bad = reactionItem({
      id: "7100000000000000062",
      profile: repUrl(1),
      author: EXAMPLE_CO,
    });
    if (typeof bad === "object" && bad && !Array.isArray(bad)) {
      bad.linkedinUrl = "javascript:alert(1)";
      const post = bad.post;
      if (typeof post === "object" && post && !Array.isArray(post)) {
        post.linkedinUrl = "https://evil.example.com/x";
      }
    }
    const res = await ingest([good, bad]);
    expect(res.skipped).toEqual({ no_post_url: 1 });
    const s = fakeDb.tables.radarSignal[0];
    expect(str(s?.postUrl).startsWith("https://www.linkedin.com/")).toBe(true);
    expect(str(s?.actionUrl).startsWith("https://www.linkedin.com/")).toBe(
      true,
    );
  });
});

describe("resolvePendingSignals", () => {
  it("makes a signal ready once its author is enriched at a normal company", async () => {
    await ingest([
      reactionItem({
        id: "7100000000000000071",
        profile: repUrl(1),
        author: personAuthor(7, "Staff Software Engineer"),
      }),
    ]);
    const person = fakeDb.tables.radarPerson[0];
    if (!person) throw new Error("no person");
    const company = fakeDb.seed("radarCompany", {
      name: "Example Seven",
      universalName: "example-seven",
    });
    Object.assign(person, {
      enrichStatus: "enriched",
      companyId: company.id,
      isTechnical: true,
    });

    const now = new Date();
    expect(await resolvePendingSignals({ now })).toEqual({
      ready: 1,
      excluded: 0,
      stillPending: 0,
    });
    expect(fakeDb.tables.radarSignal[0]).toMatchObject({
      status: "ready",
      companyId: company.id,
      readyAt: now,
    });
  });

  it("excludes as unresolved_company when enrichment found nothing", async () => {
    await ingest([
      reactionItem({
        id: "7100000000000000072",
        profile: repUrl(1),
        author: personAuthor(8, "ML Engineer"),
      }),
    ]);
    const person = fakeDb.tables.radarPerson[0];
    if (person) person.enrichStatus = "not_found";
    expect(await resolvePendingSignals({ now: new Date() })).toEqual({
      ready: 0,
      excluded: 1,
      stillPending: 0,
    });
    expect(fakeDb.tables.radarSignal[0]?.excludedReason).toBe(
      "unresolved_company",
    );
  });
});

describe("upsertCompanies", () => {
  it("keys name-only companies by nameKey and fills missing ids later", async () => {
    const competitors = await loadCompetitorMatchers();
    const first = await upsertCompanies(
      [
        {
          name: "Example Bakery Inc.",
          universalName: null,
          linkedinCompanyId: null,
          linkedinUrl: null,
        },
        {
          name: "Example Labs",
          universalName: "Example-Labs",
          linkedinCompanyId: null,
          linkedinUrl: null,
        },
      ],
      competitors,
    );
    expect(first.size).toBe(2);
    expect(
      fakeDb.tables.radarCompany.map((c) => [c.universalName, c.nameKey]),
    ).toEqual([
      [null, "example bakery"],
      ["example-labs", null],
    ]);

    await upsertCompanies(
      [
        {
          name: "Example Labs",
          universalName: "example-labs",
          linkedinCompanyId: "4242",
          linkedinUrl: null,
        },
      ],
      competitors,
    );
    expect(fakeDb.tables.radarCompany).toHaveLength(2);
    expect(fakeDb.tables.radarCompany[1]?.linkedinCompanyId).toBe("4242");
  });

  it("classifies competitors with their competitorId", async () => {
    const map = await upsertCompanies(
      [
        {
          name: "Qdrant",
          universalName: "qdrant",
          linkedinCompanyId: null,
          linkedinUrl: null,
        },
      ],
      await loadCompetitorMatchers(),
    );
    expect(map.get("un:qdrant")).toMatchObject({
      excludedAs: "competitor",
      competitorId: competitorId("qdrant"),
    });
  });
});

describe("markRepMonitorsSucceeded", () => {
  it("sets monitoredSince once and moves lastSuccessAt", async () => {
    const t1 = new Date("2026-10-01T14:00:00Z");
    const t2 = new Date("2026-10-02T14:00:00Z");
    await markRepMonitorsSucceeded({
      repIds: [str(rep.id)],
      kind: "reaction",
      at: t1,
    });
    await markRepMonitorsSucceeded({
      repIds: [str(rep.id)],
      kind: "reaction",
      at: t2,
    });
    expect(fakeDb.tables.radarRepMonitor).toHaveLength(1);
    expect(fakeDb.tables.radarRepMonitor[0]).toMatchObject({
      kind: "reaction",
      monitoredSince: t1,
      lastSuccessAt: t2,
    });
  });
});
