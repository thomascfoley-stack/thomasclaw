import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { sortBriefMail, UNSORTED_REASON } from "./sort-mail";
import {
  parseTriageAnswer,
  ruleVerdict,
  TRIAGE_BODY_LIMIT,
  triage,
  triagePrompt,
  type TriageMessage,
  type TriagePerson,
} from "./triage";

const labelled = z.object({
  id: z.string(),
  label: z.enum(["needs_you", "can_wait"]),
  from: z.string(),
  to: z.array(z.string()),
  cc: z.array(z.string()),
  subject: z.string(),
  date: z.string(),
  headers: z.record(z.string(), z.string()),
  gmail_labels: z.array(z.string()),
  body: z.string(),
});

// The labelled set the eval runs (evals/triage); the rules are checked here
// on every test run, the model only by the eval.
const set = readFileSync(
  new URL("../../../../evals/triage/emails.jsonl", import.meta.url),
  "utf8",
)
  .split("\n")
  .filter(Boolean)
  .map((line) => labelled.parse(JSON.parse(line)));

function asMessage(item: z.infer<typeof labelled>): TriageMessage {
  return {
    id: item.id,
    from: item.from,
    to: item.to,
    cc: item.cc,
    subject: item.subject,
    date: item.date,
    headers: Object.entries(item.headers).map(([name, value]) => ({
      name,
      value,
    })),
    labels: item.gmail_labels,
    body: item.body,
  };
}

const person: TriagePerson = {
  name: "Maya Okafor",
  addresses: ["maya@marlowceramics.com"],
};
const now = new Date("2026-10-22T14:30:00Z");
const base: TriageMessage = {
  id: "m1",
  from: "Ana Pereira <ana@hearthandco.com>",
  to: ["maya@marlowceramics.com"],
  cc: [],
  subject: "Friday ship date?",
  date: "2026-10-22T07:10:00-07:00",
  headers: [],
  labels: ["INBOX"],
  body: "Can you confirm Friday?",
};

describe("triage rules on the labelled set", () => {
  it("never settle a message that needs the person", () => {
    const wrong = set.filter(
      (item) => item.label === "needs_you" && ruleVerdict(asMessage(item)),
    );
    expect(wrong.map((item) => item.id)).toEqual([]);
  });

  it("settle the same 12 obvious messages as OpenDuet's rules-only run", () => {
    const settled = set.filter((item) => ruleVerdict(asMessage(item)));
    expect(settled).toHaveLength(12);
    expect(settled.every((item) => item.label === "can_wait")).toBe(true);
  });
});

describe("ruleVerdict", () => {
  it.each([
    [
      "auto-generated mail",
      { headers: [{ name: "Auto-Submitted", value: "auto-generated" }] },
    ],
    [
      "list headers in Updates",
      {
        headers: [{ name: "List-Unsubscribe", value: "<mailto:u@x.test>" }],
        labels: ["INBOX", "CATEGORY_UPDATES"],
      },
    ],
    [
      "a Google Group in Forums",
      {
        headers: [
          { name: "List-Id", value: "<security.marlowceramics.com>" },
          { name: "Precedence", value: "list" },
        ],
        labels: ["INBOX", "CATEGORY_FORUMS"],
      },
    ],
  ])("leaves %s to the model", (_label, overrides) => {
    expect(ruleVerdict({ ...base, ...overrides })).toBeNull();
  });

  it.each([
    [{ labels: ["INBOX", "CATEGORY_SOCIAL"] }, "rule:category"],
    [
      {
        headers: [{ name: "precedence", value: " Bulk " }],
        labels: ["CATEGORY_PROMOTIONS"],
      },
      "rule:bulk",
    ],
    [
      { headers: [{ name: "Auto-Submitted", value: "Auto-Replied" }] },
      "rule:auto-reply",
    ],
    [{ subject: "Accepted: Studio visit @ Fri" }, "rule:calendar-response"],
  ])("settles %o as can wait", (overrides, decidedBy) => {
    expect(ruleVerdict({ ...base, ...overrides })).toMatchObject({
      verdict: "can_wait",
      decidedBy,
    });
  });
});

describe("triagePrompt", () => {
  it("frames the message as data and says how the person received it", () => {
    const direct = triagePrompt(base, person, now);
    expect(direct).toContain("It is now 2026-10-22T14:30:00.000Z.");
    expect(direct).toContain(
      "<<<MESSAGE\nFrom: Ana Pereira <ana@hearthandco.com>",
    );
    expect(direct).not.toContain("not a direct recipient");
    expect(direct).not.toContain("\n\n\n");

    expect(
      triagePrompt(
        {
          ...base,
          to: ["sam@marlowceramics.com"],
          cc: ["Maya <MAYA@marlowceramics.com>"],
        },
        person,
        now,
      ),
    ).toContain("(Maya Okafor is copied, not a direct recipient.)");
    expect(
      triagePrompt(
        {
          ...base,
          to: ["security@marlowceramics.com"],
          headers: [
            { name: "List-Id", value: "<security.marlowceramics.com>" },
          ],
        },
        person,
        now,
      ),
    ).toContain("through the group or list <security.marlowceramics.com>");
    expect(
      triagePrompt(
        { ...base, to: ["co-maya@marlowceramics.com"] },
        person,
        now,
      ),
    ).toContain("(Maya Okafor is not named as a recipient.)");
  });

  it("bounds the body", () => {
    const prompt = triagePrompt(
      { ...base, body: "x".repeat(10_000) },
      person,
      now,
    );
    expect(prompt).toContain("x".repeat(TRIAGE_BODY_LIMIT));
    expect(prompt).not.toContain("x".repeat(TRIAGE_BODY_LIMIT + 1));
  });
});

describe("parseTriageAnswer", () => {
  it("reads a fenced or surrounded object", () => {
    expect(
      parseTriageAnswer(
        'Sure.\n```json\n{"verdict":"can_wait","reason":" A receipt. "}\n```',
      ),
    ).toEqual({ verdict: "can_wait", reason: "A receipt." });
  });

  it.each([
    "It can wait.",
    '{"verdict": "needs_you"}',
    '{"verdict": "urgent", "reason": "Now."}',
    '{"verdict": "needs_you", "reason": ""}',
    "{not json}",
  ])("refuses %s", (text) => {
    expect(() => parseTriageAnswer(text)).toThrow();
  });
});

describe("triage", () => {
  const signal = new AbortController().signal;

  it("asks the model only when no rule applies", async () => {
    const complete = vi.fn(
      async () => '{"verdict":"needs_you","reason":"Ana needs a date today."}',
    );
    await expect(
      triage({ ...base, labels: ["CATEGORY_SOCIAL"] }, person, {
        complete,
        model: "m",
        now,
        signal,
      }),
    ).resolves.toMatchObject({ decidedBy: "rule:category" });
    expect(complete).not.toHaveBeenCalled();
    await expect(
      triage(base, person, { complete, model: "house/kimi-k3", now, signal }),
    ).resolves.toEqual({
      verdict: "needs_you",
      reason: "Ana needs a date today.",
      decidedBy: "model:house/kimi-k3",
    });
    expect(complete).toHaveBeenCalledWith(
      expect.stringContaining("Subject: Friday ship date?"),
      signal,
    );
  });
});

describe("sortBriefMail", () => {
  const options = { now, perCallMs: 1000, totalMs: 5000 };

  it("applies rules and leaves the rest unsorted without a model", async () => {
    const sorted = await sortBriefMail(
      [base, { ...base, id: "m2", labels: ["CATEGORY_SOCIAL"] }],
      person,
      null,
      options,
    );
    expect(sorted.results).toEqual([
      { verdict: "not_sorted", reason: null, decidedBy: null },
      {
        verdict: "can_wait",
        reason: "Gmail filed it under Promotions or Social.",
        decidedBy: "rule:category",
      },
    ]);
    expect(sorted).toMatchObject({ byRules: 1, byModel: 0, failed: 0 });
  });

  it("puts what the model could not sort under needs you", async () => {
    const complete = vi
      .fn<(prompt: string, signal: AbortSignal) => Promise<string>>()
      .mockResolvedValueOnce('{"verdict":"can_wait","reason":"A thank-you."}')
      .mockRejectedValueOnce(new Error("provider down"));
    const sorted = await sortBriefMail(
      [base, { ...base, id: "m2" }],
      person,
      { complete, model: "m" },
      options,
    );
    expect(sorted.results.map((entry) => entry.verdict).sort()).toEqual([
      "can_wait",
      "needs_you",
    ]);
    expect(sorted.results).toContainEqual({
      verdict: "needs_you",
      reason: UNSORTED_REASON,
      decidedBy: "error",
    });
    expect(sorted).toMatchObject({ byModel: 1, failed: 1 });
  });

  it("stops asking once the time budget is spent", async () => {
    const complete = vi.fn(
      async () => '{"verdict":"can_wait","reason":"Fine."}',
    );
    const sorted = await sortBriefMail(
      [base],
      person,
      { complete, model: "m" },
      { ...options, totalMs: 0 },
    );
    expect(complete).not.toHaveBeenCalled();
    expect(sorted.results[0]).toMatchObject({
      verdict: "needs_you",
      decidedBy: "error",
    });
  });

  it("aborts a call that outlives its per-call budget", async () => {
    const complete = vi.fn(
      (_prompt: string, signal: AbortSignal) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const sorted = await sortBriefMail(
      [base],
      person,
      { complete, model: "m" },
      { ...options, perCallMs: 20 },
    );
    expect(sorted.failed).toBe(1);
  });
});
