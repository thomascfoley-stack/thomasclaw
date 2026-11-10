import { describe, expect, it } from "vitest";
import type { DynamicToolUIPart } from "ai";
import { parseAgentReply } from "./schema";

function call(output: object, toolName = "ask_agent"): DynamicToolUIPart {
  return {
    type: "dynamic-tool",
    toolName,
    toolCallId: "t1",
    state: "output-available",
    input: {},
    output,
  };
}

describe("parseAgentReply", () => {
  it("reads another agent's answer", () => {
    expect(
      parseAgentReply(
        call({
          asked: true,
          agent: "SDR",
          agentId: "c1",
          personalityId: "p1",
          reply: "Acme is in stage 2.",
        }),
      ),
    ).toEqual({
      agent: "SDR",
      agentId: "c1",
      personalityId: "p1",
      reply: "Acme is in stage 2.",
    });
  });

  it("leaves a failed ask and other tools to the chip", () => {
    expect(parseAgentReply(call({ asked: false, error: "busy" }))).toBeNull();
    expect(
      parseAgentReply(
        call(
          { asked: true, agent: "SDR", agentId: "c1", reply: "x" },
          "list_agents",
        ),
      ),
    ).toBeNull();
  });
});
