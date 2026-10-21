import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  historyToMessages,
  messageText,
  messageUsedTools,
} from "./messages.ts";

test("keeps text and flags tool use, dropping tool payloads", () => {
  const [message] = historyToMessages([
    {
      id: "m1",
      role: "assistant",
      content: [
        { type: "step-start" },
        { type: "tool-COMPOSIO_SEARCH_TOOLS", input: { secret: "x" } },
        { type: "text", text: "Here is " },
        { type: "text", text: "your answer." },
      ],
    },
  ]);
  assert.deepEqual(message, {
    id: "m1",
    role: "assistant",
    metadata: { usedTools: true },
    parts: [{ type: "text", text: "Here is your answer." }],
  });
});

test("skips empty, malformed and partless rows", () => {
  assert.deepEqual(
    historyToMessages([
      { id: "a", role: "assistant", content: [] },
      { id: "b", role: "user", content: null },
      { id: "c", role: "user", content: "text" },
      { id: "d", role: "assistant", content: [{ type: "step-start" }] },
    ]),
    [],
  );
});

test("live messages report tool parts", () => {
  assert.equal(
    messageUsedTools({
      id: "x",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "t",
          toolCallId: "1",
          state: "input-available",
          input: {},
        },
      ],
    }),
    true,
  );
  assert.equal(messageText([{ type: "reasoning" }]), "");
});
