import { describe, expect, it } from "vitest";
import {
  barWidthPct,
  buildTakeaway,
  parseRadarParams,
  personLabel,
  radarCeoLeadsInput,
  radarFeedInput,
  radarParamsToQuery,
  repLabel,
  safeLinkedInHref,
  type RadarParams,
} from "./radar-format";

function getter(q: string) {
  const sp = new URLSearchParams(q);
  return (k: string) => sp.get(k);
}

describe("parseRadarParams", () => {
  it("falls back to defaults for missing or invalid values", () => {
    expect(parseRadarParams(getter(""))).toEqual({
      view: "accounts",
      window: "7d",
      icpOnly: false,
      companyId: null,
      feed: "signals",
    });
    expect(
      parseRadarParams(
        getter("view=admin&window=90d&icp=yes&excluded=true&feed=everything"),
      ),
    ).toEqual({
      view: "accounts",
      window: "7d",
      icpOnly: false,
      companyId: null,
      feed: "signals",
    });
  });

  it("reads every supported key", () => {
    expect(
      parseRadarParams(
        getter("view=reps&window=24h&icp=1&company=cmp_example01&feed=noise"),
      ),
    ).toEqual({
      view: "reps",
      window: "24h",
      icpOnly: true,
      companyId: "cmp_example01",
      feed: "noise",
    });
  });

  it("maps the legacy excluded=1 link to the excluded filter", () => {
    expect(parseRadarParams(getter("excluded=1")).feed).toBe("excluded");
    expect(parseRadarParams(getter("excluded=1&feed=unjudged")).feed).toBe(
      "unjudged",
    );
  });

  it("drops company ids that are not plain ids", () => {
    expect(parseRadarParams(getter("company=a%20b%3Cscript")).companyId).toBe(
      null,
    );
    expect(
      parseRadarParams(getter(`company=${"x".repeat(65)}`)).companyId,
    ).toBe(null);
  });

  it("round-trips through radarParamsToQuery", () => {
    const p: RadarParams = {
      view: "settings",
      window: "all",
      icpOnly: true,
      companyId: "cmp_1",
      feed: "noise",
    };
    expect(parseRadarParams(getter(radarParamsToQuery(p)))).toEqual(p);
  });

  it("omits defaults from the query string", () => {
    expect(radarParamsToQuery(parseRadarParams(getter("")))).toBe("");
    expect(radarParamsToQuery(parseRadarParams(getter("window=30d")))).toBe(
      "window=30d",
    );
    expect(radarParamsToQuery(parseRadarParams(getter("window=24h")))).toBe(
      "window=24h",
    );
    expect(radarParamsToQuery(parseRadarParams(getter("window=7d")))).toBe("");
  });
});

describe("radarFeedInput", () => {
  it("matches between server prefetch and client query (no companyId key when unset)", () => {
    const base = parseRadarParams(getter("window=7d"));
    expect(radarFeedInput(base)).toEqual({
      window: "7d",
      icpOnly: false,
      filter: "signals",
      limit: 50,
    });
    expect("companyId" in radarFeedInput(base)).toBe(false);
    expect(
      radarFeedInput({ ...base, companyId: "cmp_2", feed: "noise" }),
    ).toEqual({
      window: "7d",
      icpOnly: false,
      filter: "noise",
      companyId: "cmp_2",
      limit: 50,
    });
  });
});

describe("radarCeoLeadsInput", () => {
  it("carries the same window and ICP filters as the tiles", () => {
    const base = parseRadarParams(getter("window=24h&icp=1"));
    expect(radarCeoLeadsInput(base)).toEqual({
      window: "24h",
      icpOnly: true,
      limit: 20,
    });
    expect(radarCeoLeadsInput(parseRadarParams(getter("")))).toEqual({
      window: "7d",
      icpOnly: false,
      limit: 20,
    });
  });
});

describe("buildTakeaway", () => {
  it("leads with super and hot accounts", () => {
    expect(
      buildTakeaway({ window: "24h", tiers: { super: 2, hot: 1, warm: 4 } }),
    ).toBe(
      "In the last 24 hours, 2 super and 1 hot accounts showed competitor rep activity. Chase those first.",
    );
  });

  it("falls back to warm accounts", () => {
    expect(
      buildTakeaway({ window: "7d", tiers: { super: 0, hot: 0, warm: 3 } }),
    ).toBe(
      "In the last 7 days, no super or hot accounts. 3 warm accounts to watch.",
    );
    expect(
      buildTakeaway({ window: "7d", tiers: { super: 0, hot: 0, warm: 1 } }),
    ).toBe(
      "In the last 7 days, no super or hot accounts. 1 warm account to watch.",
    );
  });

  it("says when there is nothing", () => {
    expect(
      buildTakeaway({ window: "all", tiers: { super: 0, hot: 0, warm: 0 } }),
    ).toBe("Across all scans, no competitor activity on tracked accounts.");
  });
});

describe("safeLinkedInHref", () => {
  it("allows only https LinkedIn URLs", () => {
    expect(
      safeLinkedInHref("https://www.linkedin.com/in/jordan-example-0001"),
    ).toBe("https://www.linkedin.com/in/jordan-example-0001");
    expect(safeLinkedInHref("https://linkedin.com/company/example-ai")).toBe(
      "https://linkedin.com/company/example-ai",
    );
    expect(safeLinkedInHref("http://www.linkedin.com/in/x")).toBe(null);
    expect(safeLinkedInHref("javascript:alert(1)")).toBe(null);
    expect(safeLinkedInHref("https://www.linkedin.com.evil.example/in/x")).toBe(
      null,
    );
    expect(safeLinkedInHref(null)).toBe(null);
    expect(safeLinkedInHref("")).toBe(null);
  });
});

describe("barWidthPct", () => {
  it("scales against the max with a visible minimum", () => {
    expect(barWidthPct(10, 10)).toBe(100);
    expect(barWidthPct(5, 10)).toBe(50);
    expect(barWidthPct(1, 1000)).toBe(2);
    expect(barWidthPct(0, 10)).toBe(0);
    expect(barWidthPct(3, 0)).toBe(0);
  });
});

describe("labels", () => {
  it("formats the rep as Name, Competitor Role", () => {
    expect(
      repLabel({
        name: "Jordan Example",
        competitorName: "Example Vectors",
        roleLabel: "AE",
      }),
    ).toBe("Jordan Example, Example Vectors AE");
    expect(
      repLabel({
        name: "Jordan Example",
        competitorName: "Example Vectors",
        roleLabel: null,
      }),
    ).toBe("Jordan Example, Example Vectors");
  });

  it("formats the engaged person as Name, Title", () => {
    expect(personLabel({ name: "Riley Sample", title: "Staff Engineer" })).toBe(
      "Riley Sample, Staff Engineer",
    );
    expect(personLabel({ name: "Riley Sample", title: null })).toBe(
      "Riley Sample",
    );
    expect(personLabel({ name: null, title: " " })).toBe("Unknown person");
  });
});
