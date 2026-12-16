import { describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", () => ({ db: {} }));

import {
  buildContext,
  dropUnansweredUserTurns,
  reconstructMessages,
} from "./build-context";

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
          toolCallId: "call_0_0",
          toolName: "COMPOSIO_REMOTE_WORKBENCH",
          output: { type: "json", value: { error: "Request timed out." } },
        },
      ],
    });
  });

  it("gives every call an id any provider takes, shared with its result", () => {
    // Kimi's ids have a colon, which Claude refuses, and start over each turn.
    const turn = {
      role: "assistant",
      content: ["schedule:0", "schedule:1"].map((toolCallId) => ({
        type: "dynamic-tool",
        toolCallId,
        toolName: "schedule",
        state: "output-available",
        input: { action: "list" },
        output: { jobs: [] },
      })),
    };
    const messages = reconstructMessages([turn, turn]);
    const ids = (role: string) =>
      JSON.stringify(messages.filter((m) => m.role === role)).match(
        /(?<="toolCallId":")[^"]*/g,
      );

    expect(ids("tool")).toEqual(ids("assistant"));
    expect(new Set(ids("tool")).size).toBe(4);
    for (const id of ids("tool") ?? []) expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);
  });
});

describe("buildContext", () => {
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const rows = [
    {
      role: "user" as const,
      content: [
        { type: "text", text: "What is this?" },
        {
          type: "file-attachment",
          name: "cat.png",
          mediaType: "image/png",
          id: "file_1",
          size: 4,
        },
      ],
      createdAt: new Date("2026-12-15T10:00:00.000Z"),
    },
  ];

  it("sends an earlier picture again, bytes intact", () => {
    const messages = buildContext(rows, null, "And its colour?", {
      byId: new Map([
        ["file_1", { name: "cat.png", mediaType: "image/png", bytes }],
      ]),
      accepts: { images: true, pdfs: true },
    });

    expect(messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "What is this?" },
          { type: "image", image: bytes, mediaType: "image/png" },
        ],
      },
      { role: "user", content: "And its colour?" },
    ]);
  });

  it("names the picture when its bytes weren't loaded", () => {
    const [first] = buildContext(rows, null, "And its colour?");

    expect(first?.content).toBe("What is this?\n[attached earlier: cat.png]");
  });
});
