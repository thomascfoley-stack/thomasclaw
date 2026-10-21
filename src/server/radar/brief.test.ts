import { describe, expect, it } from "vitest";
import { buildBrief, type BriefRow } from "./brief";

function row(o: Partial<BriefRow>): BriefRow {
  return {
    companyName: "Acme Example",
    tier: "super",
    competitors30d: ["Example Vector", "Example Graph"],
    leadCompetitorName: null,
    reasons: [],
    ...o,
  };
}

describe("buildBrief", () => {
  it("names the top act rows by their first reason", () => {
    expect(
      buildBrief({
        window: "7d",
        counts: { act: 2, look: 5, watch: 12 },
        top: [
          row({
            reasons: [{ key: "multi_competitor", text: "2 competitors" }],
          }),
          row({
            companyName: "Beta Example",
            leadCompetitorName: "Example Graph",
            reasons: [{ key: "ceo_confirmed", text: "…" }],
          }),
        ],
      }),
    ).toBe(
      "Example Vector and Example Graph are both working Acme Example; Example Graph's CEO and a rep are both on Beta Example. 5 worth a look, 12 to watch.",
    );
  });

  it("falls back to the tier when the reason has no sentence form", () => {
    expect(
      buildBrief({
        window: "scan",
        counts: { act: 1, look: 0, watch: 0 },
        top: [row({ tier: "hot", reasons: [{ key: "new", text: "3 new" }] })],
      }),
    ).toBe("Acme Example is Hot. Nothing else is moving.");
  });

  it("says when nothing needs action, with the window's lead-in", () => {
    expect(
      buildBrief({
        window: "scan",
        counts: { act: 0, look: 2, watch: 1 },
        top: [],
      }),
    ).toBe(
      "In this scan, no account needs action. 2 worth a look, 1 to watch.",
    );
    expect(
      buildBrief({
        window: "all",
        counts: { act: 0, look: 0, watch: 0 },
        top: [],
      }),
    ).toBe("Across all scans, no competitor activity on tracked accounts.");
  });
});
