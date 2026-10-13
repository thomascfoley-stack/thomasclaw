import { describe, expect, it } from "vitest";
import {
  canonicalCompanyUrl,
  canonicalProfileUrl,
  clampText,
  companySlugFromUrl,
  isLinkedinSearchUrl,
  isSafeLinkedinSlug,
  isValidExternalId,
  normalizeCompanyName,
  normalizeProfileUrl,
  parseApifyDate,
  parseReactionTarget,
  parseReactionType,
  profileSlugFromUrl,
  safeLinkedinUrl,
  stripQuery,
} from "./linkedin";

describe("safeLinkedinUrl", () => {
  it("accepts https linkedin.com and www.linkedin.com", () => {
    expect(
      safeLinkedinUrl("https://www.linkedin.com/in/jordan-example-0001"),
    ).toBe("https://www.linkedin.com/in/jordan-example-0001");
    expect(safeLinkedinUrl("  https://linkedin.com/company/example-ai  ")).toBe(
      "https://linkedin.com/company/example-ai",
    );
  });

  it("re-encodes <, >, |, quotes and whitespace", () => {
    const out = safeLinkedinUrl(
      "https://www.linkedin.com/in/a>b<c|d\"e'f g?x=<1>|2",
    );
    expect(out).not.toBeNull();
    expect(out).not.toMatch(/[<>|"'\s]/);
    expect(out).toContain("%3E");
    expect(out).toContain("%7C");
  });

  it("rejects other hosts, http:, javascript: and look-alike hosts", () => {
    expect(safeLinkedinUrl("http://www.linkedin.com/in/x")).toBeNull();
    expect(safeLinkedinUrl("javascript:alert(1)")).toBeNull();
    expect(
      safeLinkedinUrl("https://linkedin.com.evil.example/in/x"),
    ).toBeNull();
    expect(safeLinkedinUrl("https://example.com/in/x")).toBeNull();
    expect(safeLinkedinUrl("https://www.linkedin.com:8443/in/x")).toBeNull();
    expect(safeLinkedinUrl("not a url")).toBeNull();
    expect(safeLinkedinUrl(null)).toBeNull();
    expect(safeLinkedinUrl(undefined)).toBeNull();
  });

  it("drops credentials", () => {
    expect(safeLinkedinUrl("https://user:pass@www.linkedin.com/in/x")).toBe(
      "https://www.linkedin.com/in/x",
    );
  });
});

describe("stripQuery", () => {
  it("drops the query and hash", () => {
    expect(stripQuery("https://www.linkedin.com/in/x?trk=a#top")).toBe(
      "https://www.linkedin.com/in/x",
    );
    expect(stripQuery(null)).toBeNull();
  });
});

describe("slugs", () => {
  it("isSafeLinkedinSlug rejects unsafe slugs", () => {
    expect(isSafeLinkedinSlug("jordan-example-0001")).toBe(true);
    expect(isSafeLinkedinSlug("ACwAAExampleRepUrnJordan01")).toBe(true);
    expect(isSafeLinkedinSlug("j%C3%B6rg.example_1")).toBe(true);
    expect(isSafeLinkedinSlug("a>b")).toBe(false);
    expect(isSafeLinkedinSlug("a b")).toBe(false);
    expect(isSafeLinkedinSlug("a".repeat(101))).toBe(false);
    expect(isSafeLinkedinSlug("")).toBe(false);
    expect(isSafeLinkedinSlug(null)).toBe(false);
  });

  it("profileSlugFromUrl reads /in/<slug> only", () => {
    expect(
      profileSlugFromUrl("https://www.linkedin.com/in/jordan-example-0001/"),
    ).toBe("jordan-example-0001");
    expect(
      profileSlugFromUrl("https://www.linkedin.com/company/example-ai"),
    ).toBeNull();
    expect(profileSlugFromUrl("https://example.com/in/jordan")).toBeNull();
  });

  it("normalizeProfileUrl keeps URN-style case and strips query and trailing slash", () => {
    expect(
      normalizeProfileUrl(
        "https://WWW.LinkedIn.com/in/ACwAAExampleRepUrnJordan01/?trk=x#y",
      ),
    ).toBe("https://www.linkedin.com/in/ACwAAExampleRepUrnJordan01");
    expect(
      normalizeProfileUrl("https://linkedin.com/in/jordan-example-0001"),
    ).toBe("https://www.linkedin.com/in/jordan-example-0001");
    expect(normalizeProfileUrl("linkedin.com/in/jordan-example-0001")).toBe(
      "https://www.linkedin.com/in/jordan-example-0001",
    );
    expect(
      normalizeProfileUrl("https://www.linkedin.com/company/example-ai"),
    ).toBeNull();
    expect(normalizeProfileUrl(null)).toBeNull();
  });

  it("canonical URLs throw on unsafe slugs", () => {
    expect(canonicalProfileUrl("jordan-example-0001")).toBe(
      "https://www.linkedin.com/in/jordan-example-0001",
    );
    expect(canonicalCompanyUrl("example-ai")).toBe(
      "https://www.linkedin.com/company/example-ai",
    );
    expect(() => canonicalProfileUrl("a>b")).toThrow();
    expect(() => canonicalCompanyUrl("a b")).toThrow();
  });

  it("companySlugFromUrl and search URLs", () => {
    expect(
      companySlugFromUrl("https://www.linkedin.com/company/example-ai/posts"),
    ).toBe("example-ai");
    const search =
      "https://www.linkedin.com/search/results/all/?keywords=Example%20Robotics";
    expect(isLinkedinSearchUrl(search)).toBe(true);
    expect(companySlugFromUrl(search)).toBeNull();
    expect(
      isLinkedinSearchUrl("https://www.linkedin.com/company/example-ai"),
    ).toBe(false);
    expect(isLinkedinSearchUrl(null)).toBe(false);
  });
});

describe("normalizeCompanyName", () => {
  it("lower-cases, strips punctuation and suffixes, collapses whitespace", () => {
    expect(normalizeCompanyName("Example Robotics Labs, Inc.")).toBe(
      "example robotics labs",
    );
    expect(normalizeCompanyName("  Example   GmbH ")).toBe("example");
    expect(normalizeCompanyName("Acme.ai LLC")).toBe("acme ai");
    expect(normalizeCompanyName("Inc.")).toBeNull();
    expect(normalizeCompanyName(null)).toBeNull();
  });
});

describe("reaction parsing", () => {
  it.each([
    ["Jordan Example likes this", "like"],
    ["Jordan Example loves this", "love"],
    ["Jordan Example celebrates this", "celebrate"],
    ["Jordan Example supports this", "support"],
    ["Jordan Example finds this insightful", "insightful"],
    ["Jordan Example finds this funny", "funny"],
    ["Jordan Example reacted", "unknown"],
  ] as const)("%s -> %s", (action, type) => {
    expect(parseReactionType(action)).toBe(type);
    expect(parseReactionTarget(action)).toBe("post");
  });

  it("a reaction to a comment is funny + comment", () => {
    const action = "Jordan Example found Casey Sample's comment on this funny";
    expect(parseReactionType(action)).toBe("funny");
    expect(parseReactionTarget(action)).toBe("comment");
  });

  it("the last verb wins when the name contains one", () => {
    expect(parseReactionType("Joy Love likes this")).toBe("like");
  });

  it("null action", () => {
    expect(parseReactionType(null)).toBe("unknown");
    expect(parseReactionTarget(undefined)).toBe("post");
  });
});

describe("clampText", () => {
  it("trims, drops NUL and clamps with an ellipsis", () => {
    expect(clampText("  hello\u0000 world  ", 100)).toBe("hello world");
    expect(clampText("abcdefghij", 5)).toBe("abcd…");
    expect(clampText("abcdefghij", 5)?.length).toBe(5);
    expect(clampText("   ", 10)).toBeNull();
    expect(clampText(null, 10)).toBeNull();
  });
});

describe("parseApifyDate", () => {
  it("prefers ISO, falls back to ms, null when invalid", () => {
    expect(parseApifyDate("2026-10-09T03:12:45.100Z", 0)?.toISOString()).toBe(
      "2026-10-09T03:12:45.100Z",
    );
    expect(parseApifyDate(null, 1791515565100)?.toISOString()).toBe(
      "2026-10-09T03:12:45.100Z",
    );
    expect(parseApifyDate("not a date", 1791515565100)?.toISOString()).toBe(
      "2026-10-09T03:12:45.100Z",
    );
    expect(parseApifyDate("garbage", null)).toBeNull();
    expect(parseApifyDate(undefined)).toBeNull();
    expect(parseApifyDate(null, Number.NaN)).toBeNull();
  });
});

describe("isValidExternalId", () => {
  it("accepts ids and urns, rejects junk", () => {
    expect(isValidExternalId("7300000000000000101")).toBe(true);
    expect(isValidExternalId("urn:li:activity:7300000000000000101")).toBe(true);
    expect(isValidExternalId("")).toBe(false);
    expect(isValidExternalId("a b")).toBe(false);
    expect(isValidExternalId("x".repeat(101))).toBe(false);
  });
});
