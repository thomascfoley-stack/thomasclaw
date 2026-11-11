import { describe, expect, it } from "vitest";
import {
  agentColor,
  agentLabel,
  agentShape,
  buildHeartbeatPrompt,
  isQuietHeartbeat,
} from "./agent-identity";

describe("agent identity", () => {
  it("falls back to a neutral character for unknown keys", () => {
    expect(agentColor("pink")).toBe("#D4537E");
    expect(agentColor("chartreuse")).toBe(agentColor("gray"));
    expect(agentShape("hex")).toBe("hex");
    expect(agentShape(null)).toBe("blob");
  });

  it("joins name and role, or shows the name alone", () => {
    expect(agentLabel("Lena", "EA")).toBe("Lena · EA");
    expect(agentLabel("Lena", "  ")).toBe("Lena");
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
