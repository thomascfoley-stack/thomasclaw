import { describe, expect, it } from "vitest";
import type { RouterOutputs } from "~/clients/trpc";
import { leadExpiryText, statusLine } from "./ceo-lead-item";

type CeoLead = RouterOutputs["radar"]["getCeoLeads"]["items"][number];

const CEO_ACTED_AT = new Date("2026-10-10T14:00:00.000Z");
const EXPIRES_AT = new Date("2026-11-09T14:00:00.000Z");

function lead(overrides: Partial<CeoLead>): CeoLead {
  return {
    id: "lead_1",
    status: "none_found",
    competitorName: "Example Vector",
    ceo: {
      name: "Example CEO",
      linkedinUrl: "https://www.linkedin.com/in/example-ceo",
    },
    ceoAction: null,
    author: null,
    company: {
      id: "company_1",
      name: "Account",
      linkedinUrl: null,
      tier: null,
    },
    repsChecked: 5,
    skipReason: null,
    firstSeenAt: CEO_ACTED_AT,
    ceoActedAt: CEO_ACTED_AT,
    expiresAt: EXPIRES_AT,
    lastEvaluatedAt: null,
    digStartedAt: null,
    digCompletedAt: null,
    corroboratedAt: null,
    tierReason: null,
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
