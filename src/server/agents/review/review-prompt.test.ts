import { describe, expect, it } from "vitest";
import { computeScorecard } from "./scorecard";
import { buildReviewPrompt, parseReviewReply } from "./review-prompt";

const review = {
  performance: "I ran 12 checks and flagged 2 things.",
  collaboration: "Thomas answered flags within a day.",
  toUser: "Clearing flags faster would help.",
  toAgent: "I'll attach invoices every time.",
};

describe("parseReviewReply", () => {
  it("reads a fenced JSON answer with proposals", () => {
    const parsed = parseReviewReply(
      `Here you go:\n\`\`\`json\n${JSON.stringify({
        review,
        proposals: [{ kind: "add", after: "Attach invoices.", reason: "r", evidence: "e" }],
      })}\n\`\`\``,
    );
    expect(parsed.ok && parsed.reply.review).toEqual(review);
    expect(parsed.ok && parsed.reply.proposals).toHaveLength(1);
  });

  it("defaults missing proposals to none and bounds long text", () => {
    const parsed = parseReviewReply(
      JSON.stringify({ review: { ...review, toUser: "x".repeat(2000) } }),
    );
    expect(parsed.ok && parsed.reply.proposals).toEqual([]);
    expect(parsed.ok && parsed.reply.review.toUser.length).toBe(450);
  });

  it("reports empty, non-JSON and wrongly shaped answers", () => {
    expect(parseReviewReply("  ")).toEqual({
      ok: false,
      error: "The model answered with nothing.",
    });
    expect(parseReviewReply("I think you did great!")).toEqual({
      ok: false,
      error: "The model's answer was not valid JSON.",
    });
    const shape = parseReviewReply(JSON.stringify({ review: { performance: "x" } }));
    expect(shape.ok).toBe(false);
  });
});

describe("buildReviewPrompt", () => {
  const stats = computeScorecard({
    timezone: "UTC",
    runs: [{ heartbeat: false, status: "failed", resultText: null }],
    flagsRaised: [],
    flagsCleared: [],
    openFlags: 0,
    thread: [],
  });

  it("carries the numbers, the evidence, the instructions and what was turned down", () => {
    const prompt = buildReviewPrompt({
      name: "Lena",
      role: "EA",
      instructions: "Check my inbox every morning.",
      ownerName: "Thomas",
      weekKey: "2026-W46",
      stats,
      evidence: {
        corrections: ["No, the other Acme contact"],
        failures: ["Gmail token expired"],
        flagTitles: [],
      },
      rejected: ['add "Email the board weekly."'],
      pending: [],
    });
    expect(prompt).toContain("Lena · EA");
    expect(prompt).toContain("Scheduled tasks: 1 runs, 1 failed.");
    expect(prompt).toContain("- No, the other Acme contact");
    expect(prompt).toContain("- Gmail token expired");
    expect(prompt).toContain("<instructions>\nCheck my inbox every morning.\n</instructions>");
    expect(prompt).toContain('Never propose them again, in any wording:\n- add "Email the board weekly."');
    expect(prompt).toContain("at most 3 specific edits");
    expect(prompt).not.toContain("What you flagged");
  });

  it("bounds the evidence it quotes", () => {
    const prompt = buildReviewPrompt({
      name: "Lena",
      role: null,
      instructions: null,
      ownerName: "Thomas",
      weekKey: "2026-W46",
      stats,
      evidence: {
        corrections: Array.from({ length: 9 }, (_, i) => `correction ${i} ${"z".repeat(400)}`),
        failures: [],
        flagTitles: [],
      },
      rejected: [],
      pending: [],
    });
    expect(prompt.match(/^- correction/gm)).toHaveLength(5);
    expect(prompt).toContain("You have no standing instructions yet.");
  });
});
