import { beforeEach, describe, expect, it } from "vitest";
import { useUltraAgentStore } from "./ultra-agent-store";

beforeEach(() => {
  useUltraAgentStore.setState({ enabledFor: null });
});

describe("useUltraAgentStore", () => {
  it("is off by default", () => {
    expect(useUltraAgentStore.getState().enabledFor).toBeNull();
  });

  it("turns on for one conversation and off again", () => {
    useUltraAgentStore.getState().enable("a");
    expect(useUltraAgentStore.getState().enabledFor).toBe("a");
    useUltraAgentStore.getState().disable();
    expect(useUltraAgentStore.getState().enabledFor).toBeNull();
  });

  it("stays on while the same conversation is on screen", () => {
    useUltraAgentStore.getState().enable("a");
    useUltraAgentStore.getState().syncConversation("a");
    expect(useUltraAgentStore.getState().enabledFor).toBe("a");
  });

  it("turns itself off when the conversation changes, and stays off on return", () => {
    useUltraAgentStore.getState().enable("a");
    useUltraAgentStore.getState().syncConversation("b");
    expect(useUltraAgentStore.getState().enabledFor).toBeNull();
    useUltraAgentStore.getState().syncConversation("a");
    expect(useUltraAgentStore.getState().enabledFor).toBeNull();
  });
});
