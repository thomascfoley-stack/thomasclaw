import { describe, expect, it } from "vitest";
import type { OfficeBot } from "../office-bot.schema";
import { buildRoster } from "./roster";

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
