import { describe, expect, it } from "vitest";
import type { DynamicToolUIPart } from "ai";
import { parseHandoff } from "./schema";

function call(
  output: object,
  toolName = "delegate_to_agent",
): DynamicToolUIPart {
  return {
    type: "dynamic-tool",
    toolName,
    toolCallId: "t1",
    state: "output-available",
    input: {},
    output,
  };
}

const started = {
  delegated: true,
  handoffId: "h1",
  agent: "Finance",
  agentId: "c2",
  title: "Chase the Acme invoice",
  status: "queued",
};

describe("parseHandoff", () => {
  it("reads a started handoff", () => {
    expect(parseHandoff(call(started))).toEqual({
      handoffId: "h1",
      agent: "Finance",
      agentId: "c2",
      title: "Chase the Acme invoice",
    });
  });

  it("leaves a refused handoff and other tools to the chip", () => {
    expect(
      parseHandoff(call({ delegated: false, error: "Finance is busy" })),
    ).toBeNull();
    expect(parseHandoff(call(started, "ask_agent"))).toBeNull();
    const running: DynamicToolUIPart = {
      type: "dynamic-tool",
      toolName: "delegate_to_agent",
      toolCallId: "t1",
      state: "input-available",
      input: {},
    };
    expect(parseHandoff(running)).toBeNull();
  });
});
