import { describe, expect, it } from "vitest";
import {
  buildDraftRequestMessage,
  radarConversationTitle,
} from "./outreach-prompt";

describe("radarConversationTitle", () => {
  it("prefixes the company and caps the length", () => {
    expect(radarConversationTitle("  Acme   Example ")).toBe(
      "Radar · Acme Example",
    );
    const long = radarConversationTitle("A".repeat(120));
    expect(long.length).toBe(80);
    expect(long.startsWith("Radar · ")).toBe(true);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("buildDraftRequestMessage", () => {
  it("asks for an email draft for a named person with the steps and the rules", () => {
    const m = buildDraftRequestMessage({
      kind: "email_draft",
      companyId: "cmp_1",
      companyName: "Acme Example",
      person: {
        id: "person_1",
        name: "Priya Example",
        title: "VP Engineering",
      },
      touch: null,
      instructions: "mention the webinar",
      supersedesId: "act_old",
    });
    expect(m.startsWith("<radar-draft-request>")).toBe(true);
    expect(m.endsWith("</radar-draft-request>")).toBe(true);
    expect(m).toContain('kind "email_draft"');
    expect(m).toContain("Priya Example, VP Engineering (personId person_1)");
    expect(m).toContain("companyId cmp_1");
    expect(m).toContain('supersedesId "act_old"');
    expect(m).toContain("Never mention the competitor");
    expect(m).toContain("The user adds: mention the webinar");
  });

  it("asks for a connection note with its length rule when no person is given", () => {
    const m = buildDraftRequestMessage({
      kind: "linkedin_touch",
      companyId: "cmp_1",
      companyName: "Acme Example",
      person: null,
      touch: "connect",
      instructions: null,
      supersedesId: null,
    });
    expect(m).toContain('touch "connect"');
    expect(m).toContain("under 300 characters");
    expect(m).toContain("pick one from radar_account");
    expect(m).not.toContain("The user adds");
  });
});
