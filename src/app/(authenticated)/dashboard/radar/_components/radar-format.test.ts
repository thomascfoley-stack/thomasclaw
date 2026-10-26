import { describe, expect, it } from "vitest";
import {
  barWidthPct,
  parseRadarParams,
  personLabel,
  radarAccountInput,
  radarFeedInput,
  radarParamsToQuery,
  radarQueueInput,
  repLabel,
  safeLinkedInHref,
  type RadarParams,
} from "./radar-format";

function getter(q: string) {
  const sp = new URLSearchParams(q);
  return (k: string) => sp.get(k);
}

const DEFAULTS: RadarParams = {
  view: "queue",
  window: "7d",
  icpOnly: false,
  companyId: null,
  competitorSlug: null,
  categorySlug: null,
  band: null,
  feed: "signals",
};

describe("parseRadarParams", () => {
  it("falls back to defaults for missing or invalid values", () => {
    expect(parseRadarParams(getter(""))).toEqual(DEFAULTS);
    expect(
      parseRadarParams(
        getter(
          "view=admin&window=24h&icp=yes&excluded=true&feed=everything&band=hot&competitor=Pine%20cone",
        ),
      ),
    ).toEqual(DEFAULTS);
  });

  it("reads every parameter", () => {
    expect(
      parseRadarParams(
        getter(
          "view=reps&window=scan&icp=1&company=cmp_example01&competitor=pinecone&band=act&feed=noise",
        ),
      ),
    ).toEqual({
      view: "reps",
      window: "scan",
      icpOnly: true,
      companyId: "cmp_example01",
      competitorSlug: "pinecone",
      categorySlug: null,
      band: "act",
      feed: "noise",
    });
  });

  it("maps the old Signals tab and the old excluded flag", () => {
    expect(parseRadarParams(getter("view=accounts")).view).toBe("queue");
    expect(parseRadarParams(getter("excluded=1")).feed).toBe("excluded");
    expect(parseRadarParams(getter("excluded=1&feed=signals")).feed).toBe(
      "signals",
    );
  });

  it("rejects unsafe company ids and competitor slugs", () => {
    expect(parseRadarParams(getter("company=../x")).companyId).toBeNull();
    expect(parseRadarParams(getter("competitor=Pinecone")).competitorSlug).toBe(
      null,
    );
    expect(
      parseRadarParams(getter(`company=${"a".repeat(65)}`)).companyId,
    ).toBeNull();
  });
});

describe("radarParamsToQuery", () => {
  it("omits defaults and round-trips the rest", () => {
    expect(radarParamsToQuery(DEFAULTS)).toBe("");
    const full: RadarParams = {
      view: "activity",
      window: "scan",
      icpOnly: true,
      companyId: "cmp_1",
      competitorSlug: "pinecone",
      categorySlug: null,
      band: "look",
      feed: "noise",
    };
    const q = radarParamsToQuery(full);
    expect(q).toBe(
      "view=activity&window=scan&icp=1&competitor=pinecone&band=look&company=cmp_1&feed=noise",
    );
    expect(parseRadarParams(getter(q))).toEqual(full);
  });
});

describe("query inputs", () => {
  it("queue input carries the window, ICP, competitor and band filters", () => {
    expect(radarQueueInput(DEFAULTS)).toEqual({
      window: "7d",
      icpOnly: false,
      limit: 300,
    });
    expect(
      radarQueueInput({
        ...DEFAULTS,
        window: "scan",
        icpOnly: true,
        competitorSlug: "qdrant",
        categorySlug: null,
        band: "act",
      }),
    ).toEqual({
      window: "scan",
      icpOnly: true,
      competitorSlug: "qdrant",
      band: "act",
      limit: 300,
    });
    expect(
      radarQueueInput({ ...DEFAULTS, categorySlug: "graph-database" }),
    ).toMatchObject({ categorySlug: "graph-database" });
  });

  it("feed input never filters by company (the sheet does), only by competitor", () => {
    expect(radarFeedInput({ ...DEFAULTS, companyId: "cmp_2" })).toEqual({
      window: "7d",
      icpOnly: false,
      filter: "signals",
      limit: 50,
    });
    expect(
      radarFeedInput({ ...DEFAULTS, competitorSlug: "neo4j", feed: "noise" }),
    ).toEqual({
      window: "7d",
      icpOnly: false,
      filter: "noise",
      competitorSlug: "neo4j",
      limit: 50,
    });
  });

  it("account input pins the company and shares the window", () => {
    expect(radarAccountInput({ ...DEFAULTS, window: "30d" }, "cmp_3")).toEqual({
      companyId: "cmp_3",
      window: "30d",
    });
  });
});

describe("safeLinkedInHref", () => {
  it("accepts only linkedin.com https URLs", () => {
    expect(safeLinkedInHref("https://www.linkedin.com/in/x")).toBe(
      "https://www.linkedin.com/in/x",
    );
    expect(safeLinkedInHref("https://linkedin.com/in/x")).toBe(
      "https://linkedin.com/in/x",
    );
    expect(safeLinkedInHref("http://www.linkedin.com/in/x")).toBeNull();
    expect(safeLinkedInHref("https://evil.example/linkedin.com")).toBeNull();
    expect(safeLinkedInHref("javascript:alert(1)")).toBeNull();
    expect(safeLinkedInHref(null)).toBeNull();
  });
});

describe("barWidthPct", () => {
  it("scales to the max with a visible floor", () => {
    expect(barWidthPct(5, 10)).toBe(50);
    expect(barWidthPct(10, 10)).toBe(100);
    expect(barWidthPct(1, 1000)).toBe(2);
    expect(barWidthPct(0, 10)).toBe(0);
    expect(barWidthPct(3, 0)).toBe(0);
  });
});

describe("labels", () => {
  it("formats reps and people", () => {
    expect(
      repLabel({
        name: "Jo Example",
        competitorName: "Pinecone",
        roleLabel: "AE",
      }),
    ).toBe("Jo Example, Pinecone AE");
    expect(
      repLabel({
        name: "Jo Example",
        competitorName: "Pinecone",
        roleLabel: null,
      }),
    ).toBe("Jo Example, Pinecone");
    expect(personLabel({ name: " Sam ", title: "CTO" })).toBe("Sam, CTO");
    expect(personLabel({ name: "", title: null })).toBe("Unknown person");
  });
});
