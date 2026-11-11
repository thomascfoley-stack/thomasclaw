import { describe, expect, it } from "vitest";
import {
  applyEdit,
  describeEdit,
  INSTRUCTIONS_MAX,
  proposalFingerprint,
  selectNewProposals,
} from "./proposals";

const instructions = [
  "Check my inbox every morning.",
  "Draft replies to customers in a friendly tone.",
  "Never email the board directly.",
].join("\n");

describe("applyEdit", () => {
  it("adds a line at the end", () => {
    expect(
      applyEdit(instructions, { kind: "add", before: null, after: "Sign off as Lena." }),
    ).toEqual({ ok: true, text: `${instructions}\nSign off as Lena.` });
  });

  it("adds to empty instructions", () => {
    expect(applyEdit(null, { kind: "add", before: null, after: "  Be brief. " })).toEqual({
      ok: true,
      text: "Be brief.",
    });
  });

  it("replaces exact text", () => {
    const result = applyEdit(instructions, {
      kind: "replace",
      before: "in a friendly tone",
      after: "in a short, friendly tone with one question at most",
    });
    expect(result.ok && result.text).toContain(
      "Draft replies to customers in a short, friendly tone with one question at most.",
    );
  });

  it("removes a line and tidies the gap", () => {
    expect(
      applyEdit(instructions, {
        kind: "remove",
        before: "Draft replies to customers in a friendly tone.",
        after: null,
      }),
    ).toEqual({
      ok: true,
      text: "Check my inbox every morning.\n\nNever email the board directly.",
    });
  });

  it("refuses an edit whose text is no longer there", () => {
    expect(
      applyEdit(instructions, { kind: "remove", before: "Call me daily.", after: null }),
    ).toEqual({ ok: false, reason: "missing" });
    expect(
      applyEdit(null, { kind: "replace", before: "x", after: "y" }),
    ).toEqual({ ok: false, reason: "missing" });
  });

  it("refuses no-ops, malformed edits and over-long results", () => {
    expect(
      applyEdit(instructions, { kind: "replace", before: "inbox", after: "inbox" }),
    ).toEqual({ ok: false, reason: "unchanged" });
    expect(applyEdit(instructions, { kind: "add", before: null, after: " " })).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(applyEdit(instructions, { kind: "rewrite", before: null, after: "x" })).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(
      applyEdit(instructions, { kind: "add", before: null, after: "x".repeat(INSTRUCTIONS_MAX) }),
    ).toEqual({ ok: false, reason: "too_long" });
  });

  it("keeps replacement patterns literal", () => {
    const result = applyEdit("Budget is X.", { kind: "replace", before: "X", after: "$& and $1" });
    expect(result).toEqual({ ok: true, text: "Budget is $& and $1." });
  });
});

describe("proposalFingerprint", () => {
  it("ignores case, spacing and punctuation", () => {
    expect(
      proposalFingerprint({ kind: "add", before: null, after: "Sign off as Lena." }),
    ).toBe(proposalFingerprint({ kind: "add", before: null, after: "  sign off,   as LENA" }));
  });

  it("tells different edits apart", () => {
    expect(proposalFingerprint({ kind: "add", before: null, after: "A" })).not.toBe(
      proposalFingerprint({ kind: "remove", before: "A", after: null }),
    );
  });
});

describe("selectNewProposals", () => {
  const draft = (over: Record<string, string | null>) => ({
    kind: "add",
    after: "Always attach the invoice.",
    reason: "I forgot attachments twice.",
    evidence: '"You forgot the attachment" on Tue and Thu.',
    ...over,
  });

  it("keeps well-formed, applicable, new edits, at most three", () => {
    const kept = selectNewProposals(
      [
        draft({ after: "One." }),
        draft({ after: "Two." }),
        draft({ after: "Three." }),
        draft({ after: "Four." }),
      ],
      instructions,
      new Set(),
    );
    expect(kept.map((p) => p.after)).toEqual(["One.", "Two.", "Three."]);
    expect(kept[0]?.fingerprint).toBe(
      proposalFingerprint({ kind: "add", before: null, after: "One." }),
    );
  });

  it("drops edits already proposed, rejected or repeated in the batch", () => {
    const rejected = proposalFingerprint({
      kind: "add",
      before: null,
      after: "Always attach the invoice.",
    });
    const kept = selectNewProposals(
      [draft({}), draft({ after: "Be brief." }), draft({ after: "be brief" })],
      instructions,
      new Set([rejected]),
    );
    expect(kept.map((p) => p.after)).toEqual(["Be brief."]);
  });

  it("drops drafts without a reason or evidence, malformed ones and ones that don't apply", () => {
    const kept = selectNewProposals(
      [
        draft({ reason: "" }),
        draft({ evidence: null }),
        draft({ kind: "replace", before: null }),
        draft({ kind: "remove", before: "Not in the instructions." }),
        draft({ kind: "explode" }),
        draft({ kind: "Remove", before: "Never email the board directly.", after: null }),
      ],
      instructions,
      new Set(),
    );
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({
      kind: "remove",
      before: "Never email the board directly.",
      after: null,
    });
  });

  it("bounds the reason and evidence", () => {
    const [kept] = selectNewProposals(
      [draft({ reason: "r".repeat(500), evidence: "e".repeat(900) })],
      instructions,
      new Set(),
    );
    expect(kept?.reason.length).toBe(300);
    expect(kept?.evidence.length).toBe(400);
  });
});

describe("describeEdit", () => {
  it("reads like a sentence fragment", () => {
    expect(describeEdit({ kind: "add", before: null, after: "Be brief." })).toBe('add "Be brief."');
    expect(describeEdit({ kind: "remove", before: "X", after: null })).toBe('remove "X"');
    expect(describeEdit({ kind: "replace", before: "X", after: "Y" })).toBe(
      'replace "X" with "Y"',
    );
  });
});
