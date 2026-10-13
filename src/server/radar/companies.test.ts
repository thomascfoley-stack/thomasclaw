import { describe, expect, it, vi } from "vitest";

// Add one explicit investor slug; everything else comes from the real config.
vi.mock(import("./config"), async (importOriginal) => {
  const mod = await importOriginal();
  return {
    ...mod,
    RADAR_INVESTOR_COMPANIES: {
      ...mod.RADAR_INVESTOR_COMPANIES,
      universalNames: ["example-seed-partners"],
    },
  };
});

import {
  classifyCompany,
  companyRefFromPosition,
  companyRefKey,
  isInvestorCompany,
  isSelfCompany,
  matchCompetitor,
  type CompetitorMatcher,
} from "./companies";
import type { CompanyRef } from "./types";

const COMPETITORS: CompetitorMatcher[] = [
  {
    id: "comp_chroma",
    slug: "chroma",
    name: "Chroma",
    universalName: "trychroma",
    linkedinCompanyId: null,
    aliases: ["chroma", "chromadb"],
  },
  {
    id: "comp_vector",
    slug: "examplevector",
    name: "ExampleVector",
    universalName: "example-vector",
    linkedinCompanyId: "90000001",
    aliases: ["examplevector", "example vector systems"],
  },
];

function ref(over: Partial<CompanyRef>): CompanyRef {
  return {
    name: null,
    universalName: null,
    linkedinCompanyId: null,
    linkedinUrl: null,
    ...over,
  };
}

describe("companyRefKey", () => {
  it("un:, then id:, then name:, else null", () => {
    expect(
      companyRefKey(
        ref({ universalName: "Example-AI", linkedinCompanyId: "1" }),
      ),
    ).toBe("un:example-ai");
    expect(
      companyRefKey(ref({ linkedinCompanyId: "90000077", name: "X" })),
    ).toBe("id:90000077");
    expect(companyRefKey(ref({ name: "Example Robotics Labs, Inc." }))).toBe(
      "name:example robotics labs",
    );
    expect(companyRefKey(ref({}))).toBeNull();
    expect(companyRefKey(ref({ name: " , " }))).toBeNull();
  });
});

describe("companyRefFromPosition", () => {
  it("search URL -> name-only ref", () => {
    expect(
      companyRefFromPosition({
        companyName: "Example Robotics Labs",
        companyLinkedinUrl:
          "https://www.linkedin.com/search/results/all/?keywords=Example%20Robotics",
      }),
    ).toEqual(ref({ name: "Example Robotics Labs" }));
  });

  it("slug URL -> universalName and canonical URL", () => {
    expect(
      companyRefFromPosition({
        companyName: "Example AI",
        companyLinkedinUrl: "https://www.linkedin.com/company/example-ai/",
      }),
    ).toEqual(
      ref({
        name: "Example AI",
        universalName: "example-ai",
        linkedinUrl: "https://www.linkedin.com/company/example-ai",
      }),
    );
  });

  it("numeric company URL and numeric companyId -> linkedinCompanyId", () => {
    expect(
      companyRefFromPosition({
        companyName: "ExampleVector",
        companyId: 90000001,
        companyLinkedinUrl: "https://www.linkedin.com/company/90000001",
      }),
    ).toEqual(
      ref({
        name: "ExampleVector",
        linkedinCompanyId: "90000001",
        linkedinUrl: "https://www.linkedin.com/company/90000001",
      }),
    );
  });

  it("unsafe URLs are ignored", () => {
    expect(
      companyRefFromPosition({
        companyName: "Evil",
        companyLinkedinUrl: "https://evil.example/company/x",
      }),
    ).toEqual(ref({ name: "Evil" }));
  });
});

describe("matchCompetitor", () => {
  it("by linkedinCompanyId", () => {
    expect(
      matchCompetitor(
        ref({ linkedinCompanyId: "90000001", name: "Whatever" }),
        COMPETITORS,
      )?.id,
    ).toBe("comp_vector");
  });

  it("by universalName, case-insensitive", () => {
    expect(
      matchCompetitor(ref({ universalName: "TryChroma" }), COMPETITORS)?.id,
    ).toBe("comp_chroma");
  });

  it("by alias only without a slug", () => {
    expect(matchCompetitor(ref({ name: "Chroma" }), COMPETITORS)?.id).toBe(
      "comp_chroma",
    );
    expect(
      matchCompetitor(
        ref({ name: "Example Vector Systems, Inc." }),
        COMPETITORS,
      )?.id,
    ).toBe("comp_vector");
  });

  it('"Chroma" with the slug chroma does not match trychroma', () => {
    expect(
      matchCompetitor(
        ref({ name: "Chroma", universalName: "chroma" }),
        COMPETITORS,
      ),
    ).toBeNull();
  });

  it("an id-only ref alias-matches only a competitor whose id is unknown", () => {
    // Chroma's id is not known yet: the roster learns it from this match.
    expect(
      matchCompetitor(
        ref({ name: "Chroma", linkedinCompanyId: "555" }),
        COMPETITORS,
      )?.id,
    ).toBe("comp_chroma");
    // ExampleVector's id is known and differs: no match.
    expect(
      matchCompetitor(
        ref({ name: "ExampleVector", linkedinCompanyId: "555" }),
        COMPETITORS,
      ),
    ).toBeNull();
  });

  it("null and unknown refs", () => {
    expect(matchCompetitor(null, COMPETITORS)).toBeNull();
    expect(
      matchCompetitor(ref({ name: "Example AI" }), COMPETITORS),
    ).toBeNull();
  });
});

describe("isSelfCompany / isInvestorCompany / classifyCompany", () => {
  it("HydraDB by slug or name", () => {
    expect(isSelfCompany(ref({ universalName: "hydradb" }))).toBe(true);
    expect(isSelfCompany(ref({ name: "Hydra DB" }))).toBe(true);
    expect(isSelfCompany(ref({ name: "Example AI" }))).toBe(false);
    expect(isSelfCompany(null)).toBe(false);
  });

  it("investors by name pattern", () => {
    expect(isInvestorCompany(ref({ name: "Example Ventures" }))).toBe(true);
    expect(isInvestorCompany(ref({ name: "Example Capital Partners" }))).toBe(
      true,
    );
    expect(isInvestorCompany(ref({ name: "Example Fund II" }))).toBe(true);
    expect(isInvestorCompany(ref({ name: "Example AI" }))).toBe(false);
  });

  it("investors by explicit slug", () => {
    expect(
      isInvestorCompany(
        ref({ name: "Example Seed", universalName: "Example-Seed-Partners" }),
      ),
    ).toBe(true);
    expect(isInvestorCompany(null)).toBe(false);
  });

  it("classifyCompany returns competitorId and the exclusion", () => {
    expect(
      classifyCompany(ref({ universalName: "example-vector" }), COMPETITORS),
    ).toEqual({
      excludedAs: "competitor",
      competitorId: "comp_vector",
    });
    expect(
      classifyCompany(ref({ universalName: "hydradb" }), COMPETITORS),
    ).toEqual({
      excludedAs: "self",
      competitorId: null,
    });
    expect(
      classifyCompany(ref({ name: "Example Ventures" }), COMPETITORS),
    ).toEqual({
      excludedAs: "investor",
      competitorId: null,
    });
    expect(classifyCompany(ref({ name: "Example AI" }), COMPETITORS)).toEqual({
      excludedAs: null,
      competitorId: null,
    });
  });
});
