import { describe, expect, it } from "vitest";
import {
  classifyAuthorPersona,
  classifyIcpBuyer,
  isIcpQualifiedCompany,
  isUsLocation,
} from "./persona";
import type { IcpBuyerLevel } from "./types";

function persona(title: string | null, headline: string | null = null) {
  return classifyAuthorPersona({ title, headline, companyName: null });
}

describe("classifyAuthorPersona (section 4.3 table)", () => {
  const cases: Array<[string, boolean]> = [
    ["Senior Data Engineer", true],
    ["VP Marketing", false],
    ["Founder & CEO at Acme AI", true],
    ["Venture Capitalist | AI content creator", false],
    ["Solutions Engineer at ExampleVendor", false],
    ["Talent Partner, Engineering", false],
    ["Data engineering consultant", true],
    ["CEO at Example Bakery", false],
    ["Staff Software Engineer", true],
    ["Head of Growth", false],
  ];

  it.each(cases)("title %s -> technical %s", (title, technical) => {
    expect(persona(title).isTechnical).toBe(technical);
  });

  it("ignores the employer after at/@ (live headline shapes, synthetic values)", () => {
    expect(persona("Solutions Lead at Example AI").isTechnical).toBe(false);
    expect(persona("Office Manager @ Example AI").isTechnical).toBe(false);
    expect(persona("GTM @ ExampleVector").isTechnical).toBe(false);
    expect(persona("Staff Product Manager at ExampleCo").isTechnical).toBe(
      false,
    );
    expect(persona("Software Engineer at Growth Labs").isTechnical).toBe(true);
    expect(persona("Founder & CEO at Acme AI").reason).toBe("founder_tech");
    expect(
      persona(null, "Head of Data at ExampleCo | Former Founder").isTechnical,
    ).toBe(true);
  });

  it("more realistic technical titles, any seniority", () => {
    for (const t of [
      "Machine Learning Engineer",
      "Junior Software Developer",
      "Site Reliability Engineer",
      "Platform Engineering Manager",
      "Research Scientist, LLMs",
      "CTO",
      "Chief Data Officer",
      "Head of AI",
      "Enterprise Architect",
      "DevOps Lead",
      // shapes seen in live headlines (synthetic values)
      "Sr PostgreSQL Database Eng at ExampleCloud",
      "VP Eng | ExampleCo",
      "Lead DBA",
    ]) {
      expect(persona(t).isTechnical, t).toBe(true);
    }
  });

  it("more realistic non-technical titles", () => {
    for (const t of [
      "Account Executive at ExampleCloud",
      "SDR | Helping teams ship faster",
      "Technical Recruiter",
      "Managing Partner at Example Ventures",
      "Angel investor",
      "Executive Assistant to the CEO",
      "Leadership Coach",
      "Head of Demand Generation",
      "CFO",
      "LinkedIn Top Voice | Content Creator",
      "CRO at ExampleCo | 3 exits",
      "CMO, Example AI",
    ]) {
      expect(persona(t).isTechnical, t).toBe(false);
    }
  });

  it("reasons", () => {
    expect(persona("VP Marketing").reason).toBe("exclude:marketing");
    expect(persona("Senior Data Engineer").reason).toBe("include:data");
    expect(persona("Management consultant").reason).toBe(
      "soft_exclude:consultant",
    );
    expect(persona("CEO at Example Bakery").reason).toBe("no_match");
    expect(persona(null, null).reason).toBe("no_match");
  });

  it("exclusion wins over inclusion", () => {
    const r = persona("Talent Partner, Engineering");
    expect(r.isTechnical).toBe(false);
    expect(r.reason).toBe("exclude:talent");
  });

  it("soft exclude versus include", () => {
    expect(persona("Data engineering consultant").isTechnical).toBe(true);
    expect(persona("Management consultant").isTechnical).toBe(false);
  });

  it("founder_tech through the company name or the website", () => {
    expect(
      classifyAuthorPersona({
        title: "Founder & CEO",
        headline: null,
        companyName: "Example Vector Database Co",
      }),
    ).toEqual({
      isTechnical: true,
      reason: "founder_tech",
      headlineExcluded: false,
    });
    expect(
      classifyAuthorPersona({
        title: "Co-founder",
        headline: null,
        companyName: "Example Labs",
        website: "https://www.example-labs.ai",
      }).reason,
    ).toBe("founder_tech");
    expect(
      classifyAuthorPersona({
        title: "Owner",
        headline: null,
        companyName: "Example Bakery",
        website: "https://example-bakery.com",
      }).isTechnical,
    ).toBe(false);
  });

  it("headlineExcluded only when the title is null", () => {
    expect(
      persona(null, "VP Marketing | Brand storyteller").headlineExcluded,
    ).toBe(true);
    expect(persona("VP Marketing", "Brand storyteller").headlineExcluded).toBe(
      false,
    );
    expect(persona(null, "Senior Data Engineer").headlineExcluded).toBe(false);
  });

  it("title and headline are combined; exclusion in either wins", () => {
    expect(persona("Software Engineer", "Angel investor").isTechnical).toBe(
      false,
    );
  });
});

describe("classifyIcpBuyer", () => {
  const levels: Array<[string, IcpBuyerLevel]> = [
    ["Staff Engineer", "senior_ic"],
    ["Principal Engineer", "senior_ic"],
    ["Head of AI Platform", "head"],
    ["VP Engineering", "vp"],
    ["Enterprise Architect", "architect"],
    ["Head of AI Innovation", "head"],
    ["Director of AI Innovation", "head"],
    ["CTO", "c_level"],
    ["Founder", "founder"],
    // founder is checked before c_level in ICP_BUYER_RULES (docs 4.3)
    ["Founder & CEO at Acme AI", "founder"],
  ];

  it.each(levels)("%s -> %s", (title, level) => {
    expect(
      classifyIcpBuyer({
        title,
        headline: null,
        isTechnical: true,
        isUsLocation: true,
      }),
    ).toEqual({ level, isIcpBuyer: true });
  });

  it("Founder & CEO of an AI startup is technical and a buyer in the US", () => {
    const title = "Founder & CEO at Acme AI";
    const p = persona(title);
    expect(p.isTechnical).toBe(true);
    const b = classifyIcpBuyer({
      title,
      headline: null,
      isTechnical: p.isTechnical,
      isUsLocation: isUsLocation("San Francisco Bay Area"),
    });
    expect(b.isIcpBuyer).toBe(true);
  });

  it("not a buyer when not technical, not in the US, or no senior title", () => {
    expect(
      classifyIcpBuyer({
        title: "CTO",
        headline: null,
        isTechnical: false,
        isUsLocation: true,
      }).isIcpBuyer,
    ).toBe(false);
    expect(
      classifyIcpBuyer({
        title: "CTO",
        headline: null,
        isTechnical: true,
        isUsLocation: false,
      }).isIcpBuyer,
    ).toBe(false);
    expect(
      classifyIcpBuyer({
        title: "Senior Data Engineer",
        headline: null,
        isTechnical: true,
        isUsLocation: true,
      }),
    ).toEqual({ level: null, isIcpBuyer: false });
  });

  it("falls back to the headline when the title is null", () => {
    expect(
      classifyIcpBuyer({
        title: null,
        headline: "VP of Engineering at Example AI",
        isTechnical: true,
        isUsLocation: true,
      }).level,
    ).toBe("vp");
  });
});

describe("isUsLocation", () => {
  it.each([
    ["San Francisco Bay Area", true],
    ["Austin, Texas, United States", true],
    ["Seattle, WA", true],
    ["New York City Metropolitan Area", true],
    ["Remote, USA", true],
    ["Denver, U.S.", true],
    ["Remote (U.S.A.)", true],
    ["U.S.-based remote", true],
    ["Lyon, France", false],
    ["London, England, United Kingdom", false],
    ["Berlin, Germany", false],
    ["Bengaluru, Karnataka, India", false],
  ] as const)("%s -> %s", (text, expected) => {
    expect(isUsLocation(text)).toBe(expected);
  });

  it("unknown location is false", () => {
    expect(isUsLocation(null)).toBe(false);
    expect(isUsLocation("  ")).toBe(false);
  });
});

describe("isIcpQualifiedCompany", () => {
  it("icpFit wins when set; else hasIcpBuyer", () => {
    expect(isIcpQualifiedCompany({ icpFit: 60, hasIcpBuyer: false })).toBe(
      true,
    );
    expect(isIcpQualifiedCompany({ icpFit: 59, hasIcpBuyer: true })).toBe(
      false,
    );
    expect(isIcpQualifiedCompany({ icpFit: null, hasIcpBuyer: true })).toBe(
      true,
    );
    expect(isIcpQualifiedCompany({ icpFit: null, hasIcpBuyer: false })).toBe(
      false,
    );
  });
});
