import { describe, expect, it } from "vitest";
import {
  buildSignalRow,
  personEnrichUrl,
  personSeedFromAuthor,
  type SignalRowContext,
} from "./signal-rows";
import type { NormalizedActivity, PersonAuthorRef } from "./types";

const NOW = new Date("2026-10-13T14:20:00.000Z");

const PERSON: PersonAuthorRef = {
  type: "person",
  personKey: "id:ACoAAExampleAuthorPriya02",
  linkedinProfileId: "ACoAAExampleAuthorPriya02",
  publicIdentifier: "priya-sample-0002",
  name: "Priya Sample",
  headline: "Senior Data Engineer at Example AI",
  linkedinUrl: "https://www.linkedin.com/in/priya-sample-0002",
  website: null,
};

function activity(over: Partial<NormalizedActivity> = {}): NormalizedActivity {
  return {
    kind: "reaction",
    externalId: "7300000000000000101",
    queryProfile: "https://www.linkedin.com/in/ACwAAExampleRepUrnJordan01",
    actorId: "ACoAAExampleRepJordan0001",
    actorVanityUrl: "https://www.linkedin.com/in/jordan-example-0001",
    reactionType: "like",
    reactionTarget: "post",
    postId: "7300000000000000001",
    postUrl: "https://www.linkedin.com/posts/priya-sample-0002_x",
    actionUrl:
      "https://www.linkedin.com/feed/update/urn:li:activity:7300000000000000101",
    postText: "Post text",
    commentText: null,
    postedAt: new Date("2026-10-07T18:00:00.000Z"),
    actedAt: new Date("2026-10-09T03:12:45.100Z"),
    author: PERSON,
    ...over,
  };
}

function ctx(over: Partial<SignalRowContext> = {}): SignalRowContext {
  return {
    scanId: "scan_example_1",
    runId: "run_example_1",
    now: NOW,
    isBaseline: false,
    rep: { id: "rep_example_1", competitorId: "comp_example_1", isCeo: true },
    authorPersonId: "person_example_1",
    companyId: "company_example_1",
    status: "ready",
    excludedReason: null,
    ...over,
  };
}

describe("buildSignalRow", () => {
  it("maps every column for a ready person reaction", () => {
    expect(buildSignalRow(activity(), ctx())).toEqual({
      repId: "rep_example_1",
      competitorId: "comp_example_1",
      kind: "reaction",
      externalId: "7300000000000000101",
      reactionType: "like",
      reactionTarget: "post",
      repIsCeo: true,
      postId: "7300000000000000001",
      postUrl: "https://www.linkedin.com/posts/priya-sample-0002_x",
      actionUrl:
        "https://www.linkedin.com/feed/update/urn:li:activity:7300000000000000101",
      postText: "Post text",
      commentText: null,
      postedAt: new Date("2026-10-07T18:00:00.000Z"),
      actedAt: new Date("2026-10-09T03:12:45.100Z"),
      actedAtExact: true,
      isBaseline: false,
      authorType: "person",
      authorPersonId: "person_example_1",
      authorName: "Priya Sample",
      authorHeadline: "Senior Data Engineer at Example AI",
      authorLinkedinUrl: "https://www.linkedin.com/in/priya-sample-0002",
      companyId: "company_example_1",
      status: "ready",
      excludedReason: null,
      readyAt: NOW,
      firstSeenScanId: "scan_example_1",
      firstSeenRunId: "run_example_1",
      firstSeenAt: NOW,
    });
  });

  it("copies repIsCeo from the rep snapshot", () => {
    const row = buildSignalRow(
      activity(),
      ctx({ rep: { id: "r", competitorId: "c", isCeo: false } }),
    );
    expect(row.repIsCeo).toBe(false);
  });

  it("clamps a future actedAt to now", () => {
    const row = buildSignalRow(
      activity({ actedAt: new Date("2026-10-14T00:00:00.000Z") }),
      ctx(),
    );
    expect(row.actedAt).toEqual(NOW);
    expect(row.actedAtExact).toBe(true);
  });

  it("falls back to now with actedAtExact=false", () => {
    const row = buildSignalRow(activity({ actedAt: null }), ctx());
    expect(row.actedAt).toEqual(NOW);
    expect(row.actedAtExact).toBe(false);
  });

  it("readyAt only for ready rows; excludedReason only for excluded rows", () => {
    const excluded = buildSignalRow(
      activity(),
      ctx({ status: "excluded", excludedReason: "non_technical_author" }),
    );
    expect(excluded.readyAt).toBeNull();
    expect(excluded.excludedReason).toBe("non_technical_author");
    const pending = buildSignalRow(
      activity(),
      ctx({ status: "pending_enrichment", excludedReason: "colleague" }),
    );
    expect(pending.readyAt).toBeNull();
    expect(pending.excludedReason).toBeNull();
  });

  it("company author: no person, company name and URL", () => {
    const row = buildSignalRow(
      activity({
        author: {
          type: "company",
          company: {
            name: "Example AI",
            universalName: "example-ai",
            linkedinCompanyId: null,
            linkedinUrl: "https://www.linkedin.com/company/example-ai",
          },
        },
      }),
      ctx({ authorPersonId: "should-be-ignored", isBaseline: true }),
    );
    expect(row.authorType).toBe("company");
    expect(row.authorPersonId).toBeNull();
    expect(row.authorName).toBe("Example AI");
    expect(row.authorHeadline).toBeNull();
    expect(row.authorLinkedinUrl).toBe(
      "https://www.linkedin.com/company/example-ai",
    );
    expect(row.isBaseline).toBe(true);
  });

  it("comment rows carry commentText and no reaction fields", () => {
    const row = buildSignalRow(
      activity({
        kind: "comment",
        reactionType: null,
        reactionTarget: null,
        commentText: "Nice",
      }),
      ctx(),
    );
    expect(row.kind).toBe("comment");
    expect(row.commentText).toBe("Nice");
    expect(row.reactionType).toBeNull();
    expect(row.reactionTarget).toBeNull();
  });

  it("does not share Date instances with the context", () => {
    const row = buildSignalRow(activity({ actedAt: null }), ctx());
    expect(row.firstSeenAt).not.toBe(NOW);
    expect(row.actedAt).not.toBe(row.firstSeenAt);
  });
});

describe("personSeedFromAuthor / personEnrichUrl", () => {
  it("seed carries identity fields only", () => {
    expect(personSeedFromAuthor(PERSON)).toEqual({
      personKey: "id:ACoAAExampleAuthorPriya02",
      linkedinProfileId: "ACoAAExampleAuthorPriya02",
      publicIdentifier: "priya-sample-0002",
      linkedinUrl: "https://www.linkedin.com/in/priya-sample-0002",
      name: "Priya Sample",
      headline: "Senior Data Engineer at Example AI",
    });
  });

  it("prefers the canonical slug URL, else the normalized stored URL", () => {
    expect(
      personEnrichUrl({
        publicIdentifier: "priya-sample-0002",
        linkedinUrl: "https://www.linkedin.com/in/other?x=1",
      }),
    ).toBe("https://www.linkedin.com/in/priya-sample-0002");
    expect(
      personEnrichUrl({
        publicIdentifier: null,
        linkedinUrl: "https://linkedin.com/in/ACoAAExampleAuthor/?x=1",
      }),
    ).toBe("https://www.linkedin.com/in/ACoAAExampleAuthor");
    expect(
      personEnrichUrl({ publicIdentifier: "bad<", linkedinUrl: null }),
    ).toBeNull();
  });
});
