import { describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", () => ({ db: {} }));

import { dropUnansweredUserTurns, reconstructMessages } from "./build-context";

describe("dropUnansweredUserTurns", () => {
  it("drops another scheduled task's prompt that is still in flight", () => {
    const rows = [
      { role: "user", id: "s0" },
      { role: "assistant", id: "s0_reply" },
      // S1 is still running elsewhere: its empty reply row was filtered out.
      { role: "user", id: "s1" },
    ];

    expect(dropUnansweredUserTurns(rows).map((r) => r.id)).toEqual([
      "s0",
      "s0_reply",
    ]);
  });

  it("keeps answered turns, including a run's own earlier segments", () => {
    const rows = [
      { role: "user", id: "s1" },
      { role: "user", id: "s2" },
      { role: "assistant", id: "s2_seg1" },
    ];

    expect(dropUnansweredUserTurns(rows).map((r) => r.id)).toEqual([
      "s2",
      "s2_seg1",
    ]);
  });
});

describe("reconstructMessages", () => {
  it("replays a failed tool call to the model as its error", () => {
    const messages = reconstructMessages([
      {
        role: "assistant",
        content: [
          {
            type: "dynamic-tool",
            toolCallId: "call_1",
            toolName: "COMPOSIO_REMOTE_WORKBENCH",
            state: "output-error",
            input: { code: "sleep(200)" },
            errorText: "Request timed out.",
          },
        ],
      },
    ]);

    expect(messages[1]).toEqual({
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "call_1",
          toolName: "COMPOSIO_REMOTE_WORKBENCH",
          output: { type: "json", value: { error: "Request timed out." } },
        },
      ],
    });
  });
});
