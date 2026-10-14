import { describe, expect, it } from "vitest";
import commentFixture from "./__fixtures__/comment.json";
import companyAuthorFixture from "./__fixtures__/company-author.json";
import employeeFixture from "./__fixtures__/employee.json";
import profileSearchUrlFixture from "./__fixtures__/profile-search-url.json";
import profileFixture from "./__fixtures__/profile.json";
import reactionOnCommentFixture from "./__fixtures__/reaction-on-comment.json";
import reactionFixture from "./__fixtures__/reaction.json";
import {
  normalizeActivityItem,
  normalizeCommentItem,
  normalizeProfileItem,
  normalizeReactionItem,
  normalizeRosterItem,
} from "./normalize";
import type { JsonValue, NormalizeResult, NormalizedActivity } from "./types";

function ok<T>(r: NormalizeResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.reason}`);
  return r.value;
}

function reason<T>(r: NormalizeResult<T>): string | null {
  return r.ok ? null : r.reason;
}

function clone(v: JsonValue): Record<string, JsonValue> {
  const c = structuredClone(v);
  if (typeof c !== "object" || c === null || Array.isArray(c)) {
    throw new Error("fixture is not an object");
  }
  return c;
}

const REP_QUERY = "https://www.linkedin.com/in/ACwAAExampleRepUrnJordan01";

describe("normalizeReactionItem", () => {
  it("maps the reaction fixture", () => {
    const n = ok(normalizeReactionItem(reactionFixture));
    const expected: NormalizedActivity = {
      kind: "reaction",
      externalId: "7300000000000000101",
      queryProfile: REP_QUERY,
      actorId: "ACoAAExampleRepJordan0001",
      actorVanityUrl: "https://www.linkedin.com/in/jordan-example-0001",
      reactionType: "like",
      reactionTarget: "post",
      postId: "7300000000000000001",
      postUrl:
        "https://www.linkedin.com/posts/priya-sample-0002_vector-recall-drift",
      actionUrl:
        "https://www.linkedin.com/feed/update/urn:li:activity:7300000000000000101?utm_source=example",
      postText:
        "Notes on recall drift at 50M vectors & what we changed in our retrieval stack.",
      commentText: null,
      postedAt: new Date("2026-10-07T18:00:00.000Z"),
      actedAt: new Date("2026-10-09T03:12:45.100Z"),
      author: {
        type: "person",
        personKey: "id:ACoAAExampleAuthorPriya02",
        linkedinProfileId: "ACoAAExampleAuthorPriya02",
        publicIdentifier: "priya-sample-0002",
        name: "Priya Sample",
        headline: "Senior Data Engineer at Example AI",
        linkedinUrl: "https://www.linkedin.com/in/priya-sample-0002",
        website: "https://www.example-ai.dev",
      },
    };
    expect(n).toEqual(expected);
    // actedAt is the rep's action time, later than the post's own time.
    expect(n.actedAt?.getTime()).toBeGreaterThan(n.postedAt?.getTime() ?? 0);
  });

  it("a reaction to a comment on the same post is a separate signal", () => {
    const post = ok(normalizeReactionItem(reactionFixture));
    const onComment = ok(normalizeReactionItem(reactionOnCommentFixture));
    expect(onComment.reactionType).toBe("funny");
    expect(onComment.reactionTarget).toBe("comment");
    expect(onComment.postId).toBe(post.postId);
    expect(onComment.externalId).not.toBe(post.externalId);
    expect(onComment.queryProfile).toBe(post.queryProfile);
  });

  it("company author", () => {
    const n = ok(normalizeReactionItem(companyAuthorFixture));
    expect(n.reactionType).toBe("celebrate");
    expect(n.author).toEqual({
      type: "company",
      company: {
        name: "Example AI",
        universalName: "example-ai",
        linkedinCompanyId: null,
        linkedinUrl: "https://www.linkedin.com/company/example-ai",
      },
    });
    // trailing slash dropped from the actor URL
    expect(n.actorVanityUrl).toBe(
      "https://www.linkedin.com/in/morgan-example-0003",
    );
  });

  it("missing or malformed id -> no_external_id", () => {
    const noId = clone(reactionFixture);
    delete noId.id;
    expect(reason(normalizeReactionItem(noId))).toBe("no_external_id");
    const badId = clone(reactionFixture);
    badId.id = "bad id <script>";
    expect(reason(normalizeReactionItem(badId))).toBe("no_external_id");
  });

  it("no usable URL -> no_post_url", () => {
    const item = clone(reactionFixture);
    item.linkedinUrl = "https://evil.example/feed/update/1";
    const post = clone(reactionFixture.post);
    post.linkedinUrl = "javascript:alert(1)";
    post.shareLinkedinUrl = null;
    item.post = post;
    expect(reason(normalizeReactionItem(item))).toBe("no_post_url");
  });

  it("falls back to the share URL, then the item URL", () => {
    const item = clone(reactionFixture);
    const post = clone(reactionFixture.post);
    post.linkedinUrl = null;
    item.post = post;
    expect(ok(normalizeReactionItem(item)).postUrl).toBe(
      "https://www.linkedin.com/feed/update/urn:li:share:7300000000000000002",
    );
  });

  it("no author -> no_author; pub: key when there is no profile id", () => {
    const item = clone(reactionFixture);
    const post = clone(reactionFixture.post);
    post.author = null;
    item.post = post;
    expect(reason(normalizeReactionItem(item))).toBe("no_author");

    const pubOnly = clone(reactionFixture);
    const post2 = clone(reactionFixture.post);
    const author = clone(reactionFixture.post.author);
    author.id = null;
    author.profileId = null;
    post2.author = author;
    pubOnly.post = post2;
    const n = ok(normalizeReactionItem(pubOnly));
    expect(n.author.type === "person" && n.author.personKey).toBe(
      "pub:priya-sample-0002",
    );
  });

  it("only type 'profile' is a person: a missing or unknown type with a publicIdentifier is never a person", () => {
    const withAuthor = (author: Record<string, JsonValue>) => {
      const item = clone(reactionFixture);
      const post = clone(reactionFixture.post);
      post.author = author;
      item.post = post;
      return normalizeReactionItem(item);
    };
    const base = clone(reactionFixture.post.author);

    // Missing type, profile-like fields: dropped, not a person.
    const missing = { ...base };
    delete missing.type;
    expect(reason(withAuthor(missing))).toBe("no_author");
    expect(reason(withAuthor({ ...base, type: null }))).toBe("no_author");
    // A showcase page with a publicIdentifier: dropped.
    expect(
      reason(
        withAuthor({
          type: "showcase",
          name: "Example AI News",
          publicIdentifier: "example-ai-news",
          linkedinUrl: "https://www.linkedin.com/showcase/example-ai-news",
        }),
      ),
    ).toBe("no_author");
    // An unknown type that names a company page: a page author (excluded
    // later as company_page_post).
    const page = ok(
      withAuthor({
        type: "page",
        name: "Example AI News",
        publicIdentifier: "example-ai-news",
        universalName: "example-ai-news",
      }),
    );
    expect(page.author).toEqual({
      type: "company",
      company: {
        name: "Example AI News",
        universalName: "example-ai-news",
        linkedinCompanyId: null,
        linkedinUrl: "https://www.linkedin.com/company/example-ai-news",
      },
    });
    // type "profile" is still a person.
    expect(ok(withAuthor(base)).author.type).toBe("person");
  });

  it("non-object input -> invalid_item; wrong field types -> invalid_item", () => {
    expect(reason(normalizeReactionItem("nope"))).toBe("invalid_item");
    expect(reason(normalizeReactionItem(null))).toBe("invalid_item");
    const item = clone(reactionFixture);
    item.post = "not an object";
    expect(reason(normalizeReactionItem(item))).toBe("invalid_item");
  });

  it("unsafe author slug yields no canonical URL from it", () => {
    const item = clone(reactionFixture);
    const post = clone(reactionFixture.post);
    const author = clone(reactionFixture.post.author);
    author.publicIdentifier = "bad<slug>";
    author.linkedinUrl = "https://evil.example/in/x";
    post.author = author;
    item.post = post;
    const n = ok(normalizeReactionItem(item));
    expect(n.author.type === "person" && n.author.publicIdentifier).toBeNull();
    expect(n.author.type === "person" && n.author.linkedinUrl).toBeNull();
  });

  it("missing createdAt falls back to createdAtTimestamp, else null", () => {
    const item = clone(reactionFixture);
    item.createdAt = null;
    expect(ok(normalizeReactionItem(item)).actedAt?.toISOString()).toBe(
      "2026-10-09T03:12:45.100Z",
    );
    item.createdAtTimestamp = null;
    expect(ok(normalizeReactionItem(item)).actedAt).toBeNull();
  });
});

describe("normalizeCommentItem", () => {
  it("maps the comment fixture", () => {
    const n = ok(normalizeCommentItem(commentFixture));
    expect(n.kind).toBe("comment");
    expect(n.externalId).toBe("7300000000000000201");
    expect(n.commentText).toBe(
      "Great write-up on recall drift - we saw the same thing at scale.",
    );
    expect(n.reactionType).toBeNull();
    expect(n.reactionTarget).toBeNull();
    expect(n.actionUrl).toContain("commentUrn=");
    expect(n.actedAt?.toISOString()).toBe("2026-10-09T03:20:00.000Z");
    expect(n.queryProfile).toBe(REP_QUERY);
  });

  it("normalizeActivityItem dispatches by purpose", () => {
    expect(ok(normalizeActivityItem("comments", commentFixture)).kind).toBe(
      "comment",
    );
    expect(ok(normalizeActivityItem("reactions", reactionFixture)).kind).toBe(
      "reaction",
    );
  });
});

describe("normalizeRosterItem", () => {
  it("keeps the URN-style URL (query stripped) and positions in order", () => {
    const n = ok(normalizeRosterItem(employeeFixture));
    expect(n.linkedinUrl).toBe(
      "https://www.linkedin.com/in/ACwAAExampleRosterUrnSam01",
    );
    expect(n.linkedinProfileId).toBe("ACoAAExampleRosterSam00001");
    expect(n.name).toBe("Sam Example");
    expect(n.location).toBe("San Francisco Bay Area");
    expect(n.positions).toHaveLength(2);
    expect(n.positions[0]).toEqual({
      title: "Senior Enterprise Account Executive",
      company: {
        name: "ExampleVector",
        universalName: null,
        linkedinCompanyId: "90000001",
        linkedinUrl: "https://www.linkedin.com/company/90000001",
      },
    });
    expect(n.positions[1]?.title).toBe("Account Executive");
  });

  it("no usable linkedinUrl -> no_linkedin_url", () => {
    const item = clone(employeeFixture);
    item.linkedinUrl = "https://evil.example/in/x";
    expect(reason(normalizeRosterItem(item))).toBe("no_linkedin_url");
  });
});

describe("normalizeProfileItem", () => {
  it("uses currentPosition first", () => {
    const n = ok(normalizeProfileItem(profileFixture));
    expect(n).toEqual({
      linkedinProfileId: "ACoAAExampleAuthorPriya02",
      pastPositions: [
        {
          title: "Data Engineer",
          company: {
            name: "Example Analytics Inc.",
            universalName: "example-analytics",
            linkedinCompanyId: null,
            linkedinUrl: "https://www.linkedin.com/company/example-analytics",
          },
        },
      ],
      publicIdentifier: "priya-sample-0002",
      linkedinUrl: "https://www.linkedin.com/in/priya-sample-0002",
      originalQuery: "https://www.linkedin.com/in/priya-sample-0002",
      name: "Priya Sample",
      headline: "Senior Data Engineer at Example AI",
      currentPositions: [
        {
          title: "Senior Data Engineer",
          company: {
            name: "Example AI",
            universalName: "example-ai",
            linkedinCompanyId: "90000077",
            linkedinUrl: "https://www.linkedin.com/company/example-ai",
          },
        },
      ],
      location: "Seattle, Washington, United States",
      website: null,
    });
  });

  it("takes the person's website from website, else the first non-LinkedIn profileActions url", () => {
    const withAction = clone(profileFixture);
    withAction.profileActions = [
      { label: "Contact", url: "https://www.linkedin.com/in/x/overlay" },
      { label: "Visit my website", url: "https://nimbus-example.ai" },
    ];
    expect(ok(normalizeProfileItem(withAction)).website).toBe(
      "https://nimbus-example.ai",
    );
    const withSite = clone(profileFixture);
    withSite.website = "https://site-example.dev";
    withSite.profileActions = [{ url: "https://other-example.io" }];
    expect(ok(normalizeProfileItem(withSite)).website).toBe(
      "https://site-example.dev",
    );
    const unsafe = clone(profileFixture);
    unsafe.profileActions = [{ url: "javascript:alert(1)" }];
    expect(ok(normalizeProfileItem(unsafe)).website).toBeNull();
  });

  it("falls back to experience without an end date; search URL -> name-only ref; originalQuery object", () => {
    const n = ok(normalizeProfileItem(profileSearchUrlFixture));
    expect(n.originalQuery).toBe(
      "https://www.linkedin.com/in/alex-sample-0004",
    );
    expect(n.publicIdentifier).toBeNull();
    expect(n.pastPositions.map((p) => p.company.universalName)).toEqual([
      "example-studio",
    ]);
    expect(n.currentPositions).toEqual([
      {
        title: "Founder & CEO",
        company: {
          name: "Example Robotics Labs, Inc.",
          universalName: null,
          linkedinCompanyId: null,
          linkedinUrl: null,
        },
      },
    ]);
  });

  it("an item with no identity at all -> no_linkedin_url", () => {
    expect(reason(normalizeProfileItem({ firstName: "Nobody" }))).toBe(
      "no_linkedin_url",
    );
  });
});
