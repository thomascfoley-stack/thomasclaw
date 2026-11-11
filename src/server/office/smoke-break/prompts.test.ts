import { describe, expect, it } from "vitest";
import {
  extractJsonObject,
  judgePrompt,
  personaSystemPrompt,
  roundInstruction,
  stripFences,
} from "./prompts";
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

describe("personaSystemPrompt", () => {
  const base = {
    ownerName: "Thomas",
    office: "- Lena [Agents, idle]",
    memory: [],
    briefing: "",
    earlierIdeas: [],
  };

  it("gives one of the user's agents its name, role and standing instructions", () => {
    const prompt = personaSystemPrompt({
      ...base,
      participant: {
        id: "app:chat:c1",
        name: "Lena",
        team: "Agents",
        role: "Executive Assistant",
        voice: "house/kimi-k3",
        self: false,
      },
      instructions: "Watch my inbox and my calendar.",
    });
    expect(prompt).toContain("You are Lena, one of Thomas's AI agents.");
    expect(prompt).toContain("Role: Executive Assistant.");
    expect(prompt).toContain(
      "Your standing instructions from Thomas. This is your job, so speak as yourself and from it:\nWatch my inbox and my calendar.",
    );
  });

  it("leaves the instructions out for a house model and a bot without any", () => {
    expect(personaSystemPrompt({ ...base, participant: gus })).not.toContain(
      "standing instructions",
    );
  });
});

describe("judgePrompt", () => {
  it("mentions the house models only when they were there", () => {
    const withAgentsOnly = judgePrompt({
      ownerName: "Thomas",
      transcript: [],
      participants: [gus],
    });
    expect(withAgentsOnly).toContain("Thomas's AI agents argued");
    const withModels = judgePrompt({
      ownerName: "Thomas",
      transcript: [],
      participants: [
        gus,
        { ...gus, id: "model:kimi", name: "Kimi", self: true },
      ],
    });
    expect(withModels).toContain("AI agents and the house models argued");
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
