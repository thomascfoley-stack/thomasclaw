import { describe, expect, it } from "vitest";
import type { RouterOutputs } from "~/clients/trpc";
import { leadExpiryText, statusLine } from "./lead-copy";

type AccountLead = RouterOutputs["radar"]["getAccount"]["leads"][number];

const CEO_ACTED_AT = new Date("2026-10-10T14:00:00.000Z");
const EXPIRES_AT = new Date("2026-11-09T14:00:00.000Z");

function lead(overrides: Partial<AccountLead>): AccountLead {
  return {
    id: "lead_1",
    status: "none_found",
    companyId: "company_1",
    competitorName: "Example Vector",
    competitorSlug: "example-vector",
    ceo: {
      name: "Example CEO",
      linkedinUrl: "https://www.linkedin.com/in/example-ceo",
    },
    ceoAction: null,
    author: null,
    ceoActedAt: CEO_ACTED_AT,
    firstSeenAt: CEO_ACTED_AT,
    statusChangedAt: CEO_ACTED_AT,
    expiresAt: EXPIRES_AT,
    repsChecked: 5,
    skipReason: null,
    tierReason: null,
    corroboratedAt: null,
    corroboratingSignalIds: [],
    engagements: [],
    ...overrides,
  };
}

describe("lead copy", () => {
  it("names the expiry as 30 days after the CEO's engagement", () => {
    expect(leadExpiryText(EXPIRES_AT)).toBe(
      "Lead expires Nov 9 (30 days after the CEO's engagement).",
    );
  });

  it("explains a watched lead with the look-back and the expiry", () => {
    expect(statusLine(lead({}), 90)).toBe(
      "No Example Vector rep engagement in 90 days. Lead expires Nov 9 (30 days after the CEO's engagement).",
    );
    expect(statusLine(lead({ skipReason: "cooldown" }), 90)).toContain(
      "(Dug recently (cooldown))",
    );
    // The look-back defaults to 90 days until getAccount carries it.
    expect(statusLine(lead({}))).toContain("in 90 days");
  });

  it("uses the tier reason for a confirmed lead and names the check while digging", () => {
    expect(
      statusLine(
        lead({ status: "corroborated", tierReason: "CEO + AE engaged" }),
        90,
      ),
    ).toBe("CEO + AE engaged");
    expect(statusLine(lead({ status: "digging" }), 90)).toBe(
      "Checking Example Vector's reps for engagement here",
    );
    expect(statusLine(lead({ status: "expired" }), 90)).toBe(
      "Lead expired Nov 9.",
    );
  });
});
