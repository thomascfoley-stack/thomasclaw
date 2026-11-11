import { describe, expect, it } from "vitest";
import {
  buildStandupPrompt,
  needsStandupCall,
  NOTHING_TO_REPORT,
  parseStandupReply,
  renderStandupPost,
  standupFlags,
} from "./prompt";

describe("parseStandupReply", () => {
  it("reads the three labelled lines", () => {
    expect(
      parseStandupReply(
        "DONE: Sent the Acme follow-up.\nTODAY: Prep the board deck.\nNEEDS: Approve the pricing page copy",
      ),
    ).toEqual({
      kind: "report",
      done: "Sent the Acme follow-up.",
      today: "Prep the board deck.",
      needs: ["Approve the pricing page copy"],
    });
  });

  it("tolerates markdown, bullets, other label words and wrapped lines", () => {
    const reply = [
      "Here's my update:",
      "- **Since the last standup:** Triaged 14 emails",
      "  and drafted two replies.",
      "- **Today -** Chase the Globex invoice.",
      "- **Needs from you:**",
      "  - Sign off on the Q4 budget",
      "  - Tell me who owns the Initech renewal",
      "  - A third thing",
    ].join("\n");
    expect(parseStandupReply(reply)).toEqual({
      kind: "report",
      done: "Triaged 14 emails and drafted two replies.",
      today: "Chase the Globex invoice.",
      needs: ["Sign off on the Q4 budget", "Tell me who owns the Initech renewal"],
    });
  });

  it("splits a one-line list of needs on semicolons", () => {
    const report = parseStandupReply("DONE: x\nTODAY: y\nNEEDS: a decision on A; a login for B");
    expect(report.kind === "report" && report.needs).toEqual([
      "a decision on A",
      "a login for B",
    ]);
  });

  it("treats 'nothing' as no need", () => {
    const report = parseStandupReply("DONE: Watched the inbox.\nTODAY: Same.\nNEEDS: Nothing.");
    expect(report.kind === "report" && report.needs).toEqual([]);
  });

  it("reads the sentinel and empty answers as nothing to report", () => {
    expect(parseStandupReply(NOTHING_TO_REPORT)).toEqual({ kind: "nothing" });
    expect(parseStandupReply(`  ${NOTHING_TO_REPORT}.  `)).toEqual({ kind: "nothing" });
    expect(parseStandupReply("")).toEqual({ kind: "nothing" });
    expect(parseStandupReply("DONE: nothing\nTODAY: none\nNEEDS: nothing")).toEqual({
      kind: "nothing",
    });
  });

  it("keeps an unlabelled answer whole as what it did", () => {
    expect(parseStandupReply("Quiet day, I mostly watched the CRM.")).toEqual({
      kind: "report",
      done: "Quiet day, I mostly watched the CRM.",
      today: "",
      needs: [],
    });
  });

  it("doesn't take an ordinary hyphenated line for a label", () => {
    const report = parseStandupReply("DONE: Re-ran the import\nRe-checked totals\nTODAY: ship");
    expect(report.kind === "report" && report.done).toBe("Re-ran the import Re-checked totals");
  });

  it("bounds long lines", () => {
    const report = parseStandupReply(`DONE: ${"a".repeat(1000)}\nTODAY: y`);
    expect(report.kind === "report" && report.done.length).toBe(400);
  });
});

describe("renderStandupPost", () => {
  it("writes one section per agent under its name, one line for the quiet ones", () => {
    const post = renderStandupPost("Tuesday, Nov 17", [
      {
        name: "Lena",
        role: "EA",
        kind: "report",
        done: "Cleared the inbox.",
        today: "",
        needs: ["Approve the offsite budget"],
      },
      { name: "Max", role: null, kind: "nothing" },
      { name: "Rae", role: "Research", kind: "skipped", reason: "busy with another run" },
    ]);
    expect(post).toBe(
      [
        "**Standup · Tuesday, Nov 17**",
        "### Lena · EA\n- **Since the last standup:** Cleared the inbox.\n- **Today:** Nothing planned.\n- **Needs from you:** Approve the offsite budget",
        "### Max\nNothing to report.",
        "### Rae · Research\nDidn't report: busy with another run.",
      ].join("\n\n"),
    );
  });
});

describe("standupFlags", () => {
  it("raises one flag per need, at most two, with long ones shortened", () => {
    const long = `Decide ${"x".repeat(200)}`;
    const flags = standupFlags(["Approve A", long, "Third"], "Tuesday, Nov 17");
    expect(flags).toHaveLength(2);
    expect(flags[0]).toEqual({
      title: "Approve A",
      detail: "Raised in the standup on Tuesday, Nov 17.",
    });
    expect(flags[1]?.title.length).toBe(140);
    expect(flags[1]?.detail.startsWith(long)).toBe(true);
  });
});

describe("needsStandupCall", () => {
  const now = new Date("2026-11-17T16:30:00Z");
  it("asks agents with live jobs, open flags or recent activity", () => {
    expect(needsStandupCall({ lastActivityAt: null, enabledJobs: 1, openFlags: 0 }, now)).toBe(true);
    expect(needsStandupCall({ lastActivityAt: null, enabledJobs: 0, openFlags: 2 }, now)).toBe(true);
    expect(
      needsStandupCall(
        { lastActivityAt: new Date("2026-11-12T10:00:00Z"), enabledJobs: 0, openFlags: 0 },
        now,
      ),
    ).toBe(true);
  });

  it("skips a dormant agent", () => {
    expect(
      needsStandupCall(
        { lastActivityAt: new Date("2026-10-01T10:00:00Z"), enabledJobs: 0, openFlags: 0 },
        now,
      ),
    ).toBe(false);
  });
});

describe("buildStandupPrompt", () => {
  it("asks for the three lines and grounds the agent in its own numbers", () => {
    const prompt = buildStandupPrompt({
      name: "Lena",
      role: "EA",
      ownerName: "Thomas",
      dayLabel: "Tuesday, Nov 17",
      sinceLabel: "Mon 8:30 AM",
      facts: { runs: 3, failed: 1, openFlags: ["Approve A"] },
    });
    expect(prompt).toContain("Lena · EA");
    expect(prompt).toContain("ran 3 times, 1 of them failed");
    expect(prompt).toContain('"Approve A"');
    expect(prompt).toContain("DONE:");
    expect(prompt).toContain("TODAY:");
    expect(prompt).toContain("NEEDS:");
    expect(prompt).toContain(NOTHING_TO_REPORT);
    expect(prompt).toContain("can't send, post, schedule, save or change");
  });
});
