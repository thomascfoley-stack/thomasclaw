import { describe, expect, it } from "vitest";
import {
  isSelfPost,
  resolveSignalStatus,
  type SignalStatusInput,
} from "./exclusions";
import type { PersonAuthorRef } from "./types";

const REP_COMP = "comp_vector";

function input(over: Partial<SignalStatusInput> = {}): SignalStatusInput {
  return {
    selfPost: false,
    repCompetitorId: REP_COMP,
    authorRepCompetitorId: null,
    authorType: "person",
    person: {
      enrichStatus: "enriched",
      isTechnical: true,
      headlineExcluded: false,
    },
    company: { id: "company_example_ai", excludedAs: null, competitorId: null },
    ...over,
  };
}

const READY = { status: "ready", excludedReason: null };
const ex = (excludedReason: string) => ({ status: "excluded", excludedReason });

describe("resolveSignalStatus", () => {
  it("a technical person at a normal company -> ready", () => {
    expect(resolveSignalStatus(input())).toEqual(READY);
  });

  it("activity from before a rejoined rep's signalsFromAt is excluded first", () => {
    expect(
      resolveSignalStatus(
        input({ actedBeforeRepJoined: true, selfPost: true }),
      ),
    ).toEqual(ex("before_rep_joined"));
    expect(resolveSignalStatus(input({ actedBeforeRepJoined: false }))).toEqual(
      READY,
    );
  });

  it("self_post beats everything else", () => {
    expect(
      resolveSignalStatus(
        input({
          selfPost: true,
          authorRepCompetitorId: REP_COMP,
          person: {
            enrichStatus: "pending",
            isTechnical: false,
            headlineExcluded: true,
          },
        }),
      ),
    ).toEqual(ex("self_post"));
  });

  it("colleague: a known rep of the same competitor", () => {
    expect(
      resolveSignalStatus(input({ authorRepCompetitorId: REP_COMP })),
    ).toEqual(ex("colleague"));
  });

  it("author_at_competitor: a known rep of another competitor", () => {
    expect(
      resolveSignalStatus(input({ authorRepCompetitorId: "comp_other" })),
    ).toEqual(ex("author_at_competitor"));
  });

  describe("company-page posts (person posts only, the default)", () => {
    it("a normal company's page -> company_page_post, never ready", () => {
      expect(
        resolveSignalStatus(
          input({
            authorType: "company",
            person: null,
            company: { id: "co", excludedAs: null, competitorId: null },
          }),
        ),
      ).toEqual(ex("company_page_post"));
    });
    it("even a competitor's own page or an unresolved page -> company_page_post", () => {
      expect(
        resolveSignalStatus(
          input({
            authorType: "company",
            person: null,
            company: {
              id: "co",
              excludedAs: "competitor",
              competitorId: REP_COMP,
            },
          }),
        ),
      ).toEqual(ex("company_page_post"));
      expect(
        resolveSignalStatus(
          input({ authorType: "company", person: null, company: null }),
        ),
      ).toEqual(ex("company_page_post"));
    });
    it("before_rep_joined still wins over company_page_post", () => {
      expect(
        resolveSignalStatus(
          input({
            authorType: "company",
            person: null,
            actedBeforeRepJoined: true,
          }),
        ),
      ).toEqual(ex("before_rep_joined"));
    });
  });

  describe("company authors with countCompanyPagePosts on", () => {
    const company = (
      excludedAs: "competitor" | "self" | "investor" | null,
      competitorId: string | null = null,
    ) =>
      input({
        authorType: "company",
        countCompanyPagePosts: true,
        person: null,
        company: { id: "co", excludedAs, competitorId },
      });

    it("normal company page -> ready", () => {
      expect(resolveSignalStatus(company(null))).toEqual(READY);
    });
    it("the rep's own employer's page -> colleague", () => {
      expect(resolveSignalStatus(company("competitor", REP_COMP))).toEqual(
        ex("colleague"),
      );
    });
    it("another competitor's page -> author_at_competitor", () => {
      expect(resolveSignalStatus(company("competitor", "comp_other"))).toEqual(
        ex("author_at_competitor"),
      );
    });
    it("HydraDB -> author_at_hydradb", () => {
      expect(resolveSignalStatus(company("self"))).toEqual(
        ex("author_at_hydradb"),
      );
    });
    it("investor -> non_technical_author", () => {
      expect(resolveSignalStatus(company("investor"))).toEqual(
        ex("non_technical_author"),
      );
    });
    it("no company -> unresolved_company", () => {
      expect(
        resolveSignalStatus(
          input({
            authorType: "company",
            countCompanyPagePosts: true,
            person: null,
            company: null,
          }),
        ),
      ).toEqual(ex("unresolved_company"));
    });
  });

  describe("person authors", () => {
    it("headline-excluded -> non_technical_author without enrichment", () => {
      expect(
        resolveSignalStatus(
          input({
            person: {
              enrichStatus: "skipped",
              isTechnical: false,
              headlineExcluded: true,
            },
            company: null,
          }),
        ),
      ).toEqual(ex("non_technical_author"));
    });

    it("pending -> pending_enrichment", () => {
      expect(
        resolveSignalStatus(
          input({
            person: {
              enrichStatus: "pending",
              isTechnical: true,
              headlineExcluded: false,
            },
            company: null,
          }),
        ),
      ).toEqual({ status: "pending_enrichment", excludedReason: null });
    });

    it.each(["failed", "not_found", "no_company"] as const)(
      "enrich %s -> unresolved_company",
      (enrichStatus) => {
        expect(
          resolveSignalStatus(
            input({
              person: {
                enrichStatus,
                isTechnical: true,
                headlineExcluded: false,
              },
            }),
          ),
        ).toEqual(ex("unresolved_company"));
      },
    );

    it("enriched but no current company -> unresolved_company", () => {
      expect(resolveSignalStatus(input({ company: null }))).toEqual(
        ex("unresolved_company"),
      );
    });

    it("works at the rep's competitor -> colleague; at another -> author_at_competitor", () => {
      expect(
        resolveSignalStatus(
          input({
            company: {
              id: "co",
              excludedAs: "competitor",
              competitorId: REP_COMP,
            },
          }),
        ),
      ).toEqual(ex("colleague"));
      expect(
        resolveSignalStatus(
          input({
            company: {
              id: "co",
              excludedAs: "competitor",
              competitorId: "comp_other",
            },
          }),
        ),
      ).toEqual(ex("author_at_competitor"));
    });

    it("works at HydraDB -> author_at_hydradb; at an investor -> non_technical_author", () => {
      expect(
        resolveSignalStatus(
          input({
            company: { id: "co", excludedAs: "self", competitorId: null },
          }),
        ),
      ).toEqual(ex("author_at_hydradb"));
      expect(
        resolveSignalStatus(
          input({
            company: { id: "co", excludedAs: "investor", competitorId: null },
          }),
        ),
      ).toEqual(ex("non_technical_author"));
    });

    it("company exclusions are checked before the persona", () => {
      expect(
        resolveSignalStatus(
          input({
            person: {
              enrichStatus: "enriched",
              isTechnical: false,
              headlineExcluded: false,
            },
            company: { id: "co", excludedAs: "self", competitorId: null },
          }),
        ),
      ).toEqual(ex("author_at_hydradb"));
    });

    it("not technical -> non_technical_author", () => {
      expect(
        resolveSignalStatus(
          input({
            person: {
              enrichStatus: "enriched",
              isTechnical: false,
              headlineExcluded: false,
            },
          }),
        ),
      ).toEqual(ex("non_technical_author"));
    });

    it("no person row -> unresolved_company", () => {
      expect(resolveSignalStatus(input({ person: null }))).toEqual(
        ex("unresolved_company"),
      );
    });
  });
});

describe("isSelfPost", () => {
  const author: PersonAuthorRef = {
    type: "person",
    personKey: "id:ACoAAExampleRepJordan0001",
    linkedinProfileId: "ACoAAExampleRepJordan0001",
    publicIdentifier: "jordan-example-0001",
    name: "Jordan Example",
    headline: null,
    linkedinUrl: "https://www.linkedin.com/in/jordan-example-0001",
    website: null,
  };

  it("same profile id", () => {
    expect(
      isSelfPost({
        author,
        rep: {
          linkedinProfileId: "ACoAAExampleRepJordan0001",
          vanityUrl: null,
        },
        actorVanityUrl: null,
      }),
    ).toBe(true);
  });

  it("canonical URL equals the rep's vanity URL or the actor URL", () => {
    expect(
      isSelfPost({
        author: { ...author, linkedinProfileId: null },
        rep: {
          linkedinProfileId: null,
          vanityUrl: "https://linkedin.com/in/jordan-example-0001/",
        },
        actorVanityUrl: null,
      }),
    ).toBe(true);
    expect(
      isSelfPost({
        author: { ...author, linkedinProfileId: null },
        rep: { linkedinProfileId: null, vanityUrl: null },
        actorVanityUrl: "https://www.linkedin.com/in/jordan-example-0001",
      }),
    ).toBe(true);
  });

  it("another person or a company page is not a self post", () => {
    expect(
      isSelfPost({
        author: {
          ...author,
          linkedinProfileId: "ACoAAOther",
          publicIdentifier: "priya-sample-0002",
          linkedinUrl: null,
        },
        rep: {
          linkedinProfileId: "ACoAAExampleRepJordan0001",
          vanityUrl: "https://www.linkedin.com/in/jordan-example-0001",
        },
        actorVanityUrl: "https://www.linkedin.com/in/jordan-example-0001",
      }),
    ).toBe(false);
    expect(
      isSelfPost({
        author: {
          type: "company",
          company: {
            name: "Example AI",
            universalName: "example-ai",
            linkedinCompanyId: null,
            linkedinUrl: null,
          },
        },
        rep: { linkedinProfileId: null, vanityUrl: null },
        actorVanityUrl: null,
      }),
    ).toBe(false);
  });
});
