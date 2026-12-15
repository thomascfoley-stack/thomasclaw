import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AGENT_FACES,
  AGENT_PORTRAITS,
  DEFAULT_AGENT_LOOK,
  agentColor,
  agentLabel,
  buildHeartbeatPrompt,
  formatAgentLook,
  parseAgentLook,
  toggleOutfit,
  isQuietHeartbeat,
} from "./agent-identity";
import { avatarRigSchema } from "~/lib/live-avatar/rig";
import {
  PORTRAIT_RIGS,
  portraitSrc,
} from "~/app/(authenticated)/dashboard/_components/agents/portraits";

describe("agent identity", () => {
  it("falls back to a neutral colour for unknown keys", () => {
    expect(agentColor("pink")).toBe("#D4537E");
    expect(agentColor("chartreuse")).toBe(agentColor("gray"));
  });

  it("joins name and role, or shows the name alone", () => {
    expect(agentLabel("Lena", "EA")).toBe("Lena · EA");
    expect(agentLabel("Lena", "  ")).toBe("Lena");
  });
});

describe("agent look", () => {
  it("reads an owl's outfit, in a fixed order, ignoring unknown pieces", () => {
    expect(parseAgentLook("chain,tophat,jetpack")).toEqual({
      kind: "owl",
      outfit: ["tophat", "chain"],
    });
  });

  it("reads an icon, and treats anything else as a plain owl", () => {
    expect(parseAgentLook("icon:mutant-01")).toEqual({
      kind: "icon",
      key: "mutant-01",
    });
    for (const value of [null, "", "jetpack", "icon:<script>"]) {
      expect(parseAgentLook(value)).toEqual({ kind: "owl", outfit: [] });
    }
  });

  it("reads one of the cast, and treats an unknown member as a plain owl", () => {
    expect(parseAgentLook("face:mochi")).toEqual({
      kind: "face",
      key: "mochi",
    });
    expect(parseAgentLook(DEFAULT_AGENT_LOOK).kind).toBe("face");
    expect(parseAgentLook("face:nobody")).toEqual({ kind: "owl", outfit: [] });
  });

  it("reads a painted character, each of which has a picture and a rig in range", () => {
    expect(parseAgentLook("portrait:mossy")).toEqual({
      kind: "portrait",
      key: "mossy",
    });
    expect(parseAgentLook("portrait:nobody").kind).toBe("owl");
    for (const { key } of AGENT_PORTRAITS) {
      expect(existsSync(`public${portraitSrc(key)}`)).toBe(true);
      expect(avatarRigSchema.safeParse(PORTRAIT_RIGS[key]).success).toBe(true);
    }
  });

  it("names every member of the cast once", () => {
    const keys = AGENT_FACES.map((face) => face.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every((key) => /^[a-z]+$/.test(key))).toBe(true);
  });

  it("reads a simple character, including the bare shape an early version stored", () => {
    expect(parseAgentLook("blob:drop")).toEqual({
      kind: "blob",
      shape: "drop",
    });
    expect(parseAgentLook("hex")).toEqual({ kind: "blob", shape: "hex" });
  });

  it("reads a picture the user uploaded by its id, and nothing else as one", () => {
    const id = "3f0c1a52-9d1e-4a6b-8c77-0f1b2a3c4d5e";
    expect(parseAgentLook(`custom:${id}`)).toEqual({ kind: "custom", id });
    expect(formatAgentLook({ kind: "custom", id })).toBe(`custom:${id}`);
    expect(parseAgentLook("custom:../../etc").kind).toBe("owl");
    expect(parseAgentLook("custom:").kind).toBe("owl");
  });

  it("round-trips through its stored form", () => {
    for (const value of [
      "face:sunny",
      "portrait:queen-lumi",
      "tophat,monocle",
      "icon:retro-powerup-09",
      "blob:hex",
      "",
    ]) {
      expect(formatAgentLook(parseAgentLook(value))).toBe(value);
    }
  });

  it("wears one piece per group", () => {
    expect(toggleOutfit(["cap", "chain"], "tophat")).toEqual([
      "tophat",
      "chain",
    ]);
    expect(toggleOutfit(["jacket"], "suit")).toEqual(["suit"]);
    expect(toggleOutfit(["suit", "grill"], "grill")).toEqual(["suit"]);
  });
});

describe("heartbeat", () => {
  it("treats only the bare all-clear as quiet", () => {
    expect(isQuietHeartbeat("HEARTBEAT_OK")).toBe(true);
    expect(isQuietHeartbeat("  HEARTBEAT_OK.\n")).toBe(true);
    expect(isQuietHeartbeat("HEARTBEAT_OK, but Acme replied")).toBe(false);
    expect(isQuietHeartbeat("Two emails need you.")).toBe(false);
  });

  it("carries the agent's instructions and the no-action rule", () => {
    const prompt = buildHeartbeatPrompt({
      name: "Lena",
      role: "EA",
      instructions: "Watch my inbox for anything from customers.",
    });
    expect(prompt).toContain("Lena · EA");
    expect(prompt).toContain("Watch my inbox");
    expect(prompt).toContain("cannot send");
    expect(prompt).toContain("flag_for_user");
  });
});
