import { describe, expect, it } from "vitest";
import type { OfficeBot } from "../office-bot.schema";
import { buildAgentRoster, buildRoster, type AgentSpeaker } from "./roster";

function bot(
  id: string,
  status: OfficeBot["status"],
  kind: OfficeBot["kind"] = "agent",
  team = "GTM",
): OfficeBot {
  return {
    id,
    source: "feed",
    kind,
    name: id,
    team,
    role: null,
    status,
    currentTask: null,
    lastActiveAt: null,
    waitingOn: [],
    recentActivity: [],
    action: null,
  };
}

describe("buildRoster", () => {
  const bots = [
    ...Array.from({ length: 10 }, (_, i) => bot(`b${i}`, "idle")),
    bot("gone", "offline"),
    bot("cab", "idle", "schedule"),
    bot("app:model:deepseek", "idle"),
    bot("app:chat:thread", "idle", "agent", "Chats"),
  ];

  it("seats the house models first and Claude only with a key", () => {
    const without = buildRoster({
      bots,
      dayKey: "2026-10-28",
      claudeVoice: null,
    });
    expect(without.slice(0, 2).map((p) => p.name)).toEqual([
      "DeepSeek",
      "Kimi",
    ]);
    expect(without.some((p) => p.name === "Claude")).toBe(false);
    const withKey = buildRoster({
      bots,
      dayKey: "2026-10-28",
      claudeVoice: "claude-opus-5-5",
    });
    expect(withKey.find((p) => p.name === "Claude")?.voice).toBe(
      "claude-opus-5-5",
    );
  });

  it("brings at most six agents, never cabinets, offline bots or the model residents", () => {
    const roster = buildRoster({
      bots,
      dayKey: "2026-10-28",
      claudeVoice: null,
    });
    const agents = roster.filter((p) => !p.self);
    expect(agents).toHaveLength(6);
    expect(agents.map((p) => p.id)).not.toContain("gone");
    expect(agents.map((p) => p.id)).not.toContain("cab");
    expect(agents.map((p) => p.id)).not.toContain("app:model:deepseek");
    expect(agents.map((p) => p.id)).not.toContain("app:chat:thread");
    expect(new Set(agents.map((p) => p.voice))).toEqual(
      new Set(["house/kimi-k3", "house/deepseek"]),
    );
  });

  it("rotates who comes out from night to night", () => {
    const a = buildRoster({ bots, dayKey: "2026-10-28", claudeVoice: null })
      .filter((p) => !p.self)
      .map((p) => p.id);
    const b = buildRoster({ bots, dayKey: "2026-10-29", claudeVoice: null })
      .filter((p) => !p.self)
      .map((p) => p.id);
    expect(a).not.toEqual(b);
    expect(
      buildRoster({ bots, dayKey: "2026-10-28", claudeVoice: null })
        .filter((p) => !p.self)
        .map((p) => p.id),
    ).toEqual(a);
  });
});

describe("buildAgentRoster", () => {
  const speaker = (n: number): AgentSpeaker => ({
    id: `c${n}`,
    title: `Agent ${n}`,
    agentRole: n === 1 ? "Executive Assistant" : null,
    agentInstructions: n === 1 ? "  Watch my inbox.  " : null,
  });
  const agents = (count: number) =>
    Array.from({ length: count }, (_, i) => speaker(i + 1));

  it("speaks as the agents, by name, under their office ids", () => {
    const { participants, instructions } = buildAgentRoster({
      agents: agents(3),
      claudeVoice: "claude-opus-5-5",
    });
    expect(participants.map((p) => p.name)).toEqual([
      "Agent 1",
      "Agent 2",
      "Agent 3",
    ]);
    expect(participants[0]).toEqual({
      id: "app:chat:c1",
      name: "Agent 1",
      team: "Agents",
      role: "Executive Assistant",
      voice: "house/deepseek",
      self: false,
    });
    expect(participants[1]?.voice).toBe("house/kimi-k3");
    expect([...instructions]).toEqual([["app:chat:c1", "Watch my inbox."]]);
  });

  it("takes the six most recently active, in the order given", () => {
    const { participants } = buildAgentRoster({
      agents: agents(9),
      claudeVoice: null,
    });
    expect(participants.map((p) => p.id)).toEqual(
      [1, 2, 3, 4, 5, 6].map((n) => `app:chat:c${n}`),
    );
  });

  it("brings the house models only with fewer than three agents", () => {
    const two = buildAgentRoster({
      agents: agents(2),
      claudeVoice: "claude-opus-5-5",
    }).participants;
    expect(two.map((p) => p.name)).toEqual([
      "Agent 1",
      "Agent 2",
      "DeepSeek",
      "Kimi",
      "Claude",
    ]);
    const none = buildAgentRoster({
      agents: [],
      claudeVoice: null,
    }).participants;
    expect(none.map((p) => p.name)).toEqual(["DeepSeek", "Kimi"]);
    expect(none.every((p) => p.self)).toBe(true);
  });

  it("voices the agents only with the house models that resolve", () => {
    const { participants } = buildAgentRoster({
      agents: agents(4),
      claudeVoice: null,
      botVoices: ["house/kimi-k3"],
    });
    expect(new Set(participants.map((p) => p.voice))).toEqual(
      new Set(["house/kimi-k3"]),
    );
  });
});
