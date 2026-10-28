import { describe, expect, it } from "vitest";
import { extractJsonObject, roundInstruction, stripFences } from "./prompts";
import type { SmokeBreakParticipant } from "./schema";

const gus: SmokeBreakParticipant = {
  id: "gus",
  name: "Gus",
  team: "GTM",
  role: "GM",
  voice: "house/kimi-k3",
  self: false,
};

describe("roundInstruction", () => {
  it("asks for a pitch first, then an argument that names someone, then a pick", () => {
    expect(roundInstruction(1, gus, [])).toMatch(/Round 1, pitch/);
    const heard = roundInstruction(2, gus, [
      {
        round: 1,
        speakerId: "k",
        speaker: "Kimi",
        text: "Sell to banks.",
        at: "2026-10-28T11:00:00Z",
      },
    ]);
    expect(heard).toContain("Kimi: Sell to banks.");
    expect(heard).toMatch(/Start with their name/);
    expect(roundInstruction(3, gus, [])).toMatch(/bet on/);
  });
});

describe("stripFences", () => {
  it("unwraps fenced JSON and leaves bare JSON alone", () => {
    expect(stripFences('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(stripFences('  {"a":1} ')).toBe('{"a":1}');
  });
});

describe("extractJsonObject", () => {
  it("pulls the object out of surrounding prose", () => {
    expect(
      extractJsonObject('Here you go:\n{"ideas":[]}\nHope that helps.'),
    ).toBe('{"ideas":[]}');
  });
});
