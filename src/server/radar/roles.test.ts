import { describe, expect, it } from "vitest";
import { classifyTrackedRole, isCeoTitle, normalizeTitle } from "./roles";
import type { TrackedRole } from "./types";

describe("normalizeTitle", () => {
  it("lower-cases, turns & into and, collapses whitespace", () => {
    expect(normalizeTitle("  Director of  Sales &\tBD ")).toBe(
      "director of sales and bd",
    );
    expect(normalizeTitle(null)).toBe("");
  });
});

describe("classifyTrackedRole", () => {
  const cases: Array<[string, TrackedRole | null]> = [
    // AE variants
    ["Account Executive", "ae"],
    ["Strategic Account Executive", "ae"],
    ["Senior Enterprise Account Executive", "ae"],
    ["Sr. Account Executive, Mid-Market", "ae"],
    ["Enterprise AE", "ae"],
    ["Sales Manager", "ae"],
    // SDR / BDR
    ["Founding BDR", "sdr_bdr"],
    ["Sales Development Representative", "sdr_bdr"],
    ["Business Development Representative", "sdr_bdr"],
    ["SDR", "sdr_bdr"],
    // Sales leaders
    ["Head of Global Sales", "sales_leader"],
    ["Director of Commercial Sales & Business Development", "sales_leader"],
    ["VP of Sales", "sales_leader"],
    ["CRO", "sales_leader"],
    ["Chief Revenue Officer", "sales_leader"],
    ["Regional Vice President, Enterprise", "sales_leader"],
    ["Sales Director, EMEA", "sales_leader"],
    // Solutions / sales engineers
    ["Sales Engineer", "solutions_engineer"],
    ["Solutions Architect", "solutions_engineer"],
    ["Senior Solutions Engineer", "solutions_engineer"],
    // Partnerships and account management
    ["Head of Partnerships", "partnerships"],
    ["Technical Account Manager", "account_manager"],
    ["Customer Success Manager", "account_manager"],
    // CEO / founder first
    ["Founder & CEO", "ceo_founder"],
    ["Co-Founder", "ceo_founder"],
    ["CEO/Co-founder", "ceo_founder"],
    ["Founder & Head of Sales", "ceo_founder"],
    ["Interim CEO", "ceo_founder"],
    // Titles that only mention the CEO / founder
    ["Chief of Staff to the CEO", null],
    ["Chief of Staff, Office of the CEO", null],
    ["Executive Assistant to the CEO", null],
    ["EA to CEO & Founder", null],
    ["Advisor to the CEO", null],
    ["Deputy CEO", null],
    ["Chief Executive Assistant", null],
    ["Founder's Associate", null],
    ["Founder’s Office", null],
    ["Former CEO", null],
    ["VP Sales, reporting to the CEO", "sales_leader"],
    // Vertical / segment words do not drop a seller
    ["Head of Sales & Marketing", "sales_leader"],
    ["VP Sales and Marketing", "sales_leader"],
    ["Account Executive, Enterprise (Finance & Insurance)", "ae"],
    ["Account Executive, Legal Tech", "ae"],
    ["Account Executive, HR Tech", "ae"],
    // Extra sales titles
    ["Sales Lead", "sales_leader"],
    ["GTM Lead", "sales_leader"],
    ["Commercial Lead", "sales_leader"],
    ["Enterprise Sales", "ae"],
    // Not tracked
    ["Sales Operations Manager", null],
    ["Revenue Operations Lead", null],
    ["Recruiter", null],
    ["Technical Recruiter, Sales", null],
    ["Sales Enablement Manager", null],
    ["Partner Marketing Manager", null],
    ["VP Engineering", null],
    ["Software Engineer", null],
    ["Sales Intern", null],
    ["Head of Revenue Marketing", null],
    ["Marketing Partnerships Manager", null],
    ["Legal Counsel", null],
    ["Talent Partner", null],
    ["", null],
  ];

  it.each(cases)("%s -> %s", (title, role) => {
    expect(classifyTrackedRole(title)).toBe(role);
  });

  it("null title -> null", () => {
    expect(classifyTrackedRole(null)).toBeNull();
    expect(classifyTrackedRole(undefined)).toBeNull();
  });
});

describe("isCeoTitle", () => {
  it.each([
    ["Founder & CEO", true],
    ["CEO/Co-founder", true],
    ["Chief Executive Officer", true],
    ["Co-Founder", false],
    ["Founder", false],
    ["Head of Global Sales", false],
    ["CEO's Office Lead", false],
    ["Chief of Staff to the CEO", false],
    ["Advisor to the CEO", false],
    ["Deputy CEO", false],
    ["Chief Executive Assistant", false],
    ["EA to CEO & Founder", false],
    ["Co-Founder & CEO", true],
  ] as const)("%s -> %s", (title, expected) => {
    expect(isCeoTitle(title)).toBe(expected);
  });

  it("null -> false", () => {
    expect(isCeoTitle(null)).toBe(false);
  });
});
