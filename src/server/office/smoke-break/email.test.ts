import { describe, expect, it } from "vitest";
import { renderSmokeBreakEmail } from "./email";

describe("renderSmokeBreakEmail", () => {
  const mail = renderSmokeBreakEmail({
    ownerName: "Thomas",
    dayKey: "2026-10-28",
    timezone: "America/Los_Angeles",
    mood: "Heated, mostly about pricing.",
    ideas: [
      {
        title: "Usage-based tier for <b>startups</b>",
        summary: "Charge per vector stored.",
        proposedBy: "Gus",
        howItCameAbout: "Sally pushed back on the flat fee.",
        backers: ["Sally", "DeepSeek"],
        pushback: "Kimi: hard to forecast.",
        nextStep: "Model three customers' bills.",
        owner: null,
        sources: [],
      },
    ],
    participants: [
      {
        id: "g",
        name: "Gus",
        team: "GTM",
        role: null,
        voice: "x",
        self: false,
      },
    ],
    lineCount: 12,
    officeUrl: "https://app.example/dashboard/office",
  });

  it("puts the date and the top idea in the subject", () => {
    expect(mail.subject).toBe(
      "Smoke break, Wed Oct 28: Usage-based tier for <b>startups</b>",
    );
  });

  it("escapes the html and keeps a plain-text twin", () => {
    expect(mail.html).toContain(
      "Usage-based tier for &lt;b&gt;startups&lt;/b&gt;",
    );
    expect(mail.html).toContain("Proposed by Gus");
    expect(mail.html).toContain("backed by Sally, DeepSeek");
    expect(mail.text).toContain("1. Usage-based tier for <b>startups</b>");
    expect(mail.text).toContain("First step: Model three customers' bills.");
    expect(mail.text).toContain(
      "Whole conversation: https://app.example/dashboard/office",
    );
  });
});
