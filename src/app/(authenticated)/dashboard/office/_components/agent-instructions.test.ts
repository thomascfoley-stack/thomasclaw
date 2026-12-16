import { describe, expect, it } from "vitest";
import {
  normalizeFeedPayload,
  officeFeedPayload,
} from "~/server/office/feed-payload";
import {
  MEMORY_KINDS,
  memoryPayload,
  normalizeMemoryItems,
} from "~/server/office/memory-payload";
import { agentInstructions } from "./agent-instructions";

const text = agentInstructions(
  "https://claw.example/api/office/feed",
  "office_test_pass",
);
const lines = text.split("\n");
const fields = (name: string) =>
  lines
    .filter((line) => line.startsWith(`${name}: `))
    .map((line) => line.slice(name.length + 2));

describe("agentInstructions", () => {
  it("describes both requests in full, with the pass on each", () => {
    expect(fields("Method")).toEqual(["POST", "POST"]);
    expect(fields("Address")).toEqual([
      "https://claw.example/api/office/feed",
      "https://claw.example/api/office/memory",
    ]);
    expect(fields("Header")).toEqual([
      "Authorization: Bearer office_test_pass",
      "Content-Type: application/json",
      "Authorization: Bearer office_test_pass",
      "Content-Type: application/json",
    ]);
  });

  it("needs no shell and names no particular bot platform", () => {
    expect(text).not.toMatch(/curl|--data|@status|environment variable/i);
    expect(text).not.toMatch(/grok/i);
  });

  it("shows bodies the two endpoints accept", () => {
    const [status, memory] = fields("JSON body").map(
      (body) => JSON.parse(body) as object,
    );
    const snapshot = normalizeFeedPayload(officeFeedPayload.parse(status));
    expect(snapshot.bots).toHaveLength(1);
    expect(snapshot.bots[0]).toMatchObject({
      name: "Scout",
      team: "Research",
      status: "working",
      currentTask: "what it is doing now",
    });
    expect(normalizeMemoryItems(memoryPayload.parse(memory))).toMatchObject({
      dropped: 0,
      items: [{ bot: "Scout", room: "Outbound", kind: "message" }],
    });
    for (const kind of MEMORY_KINDS) expect(text).toContain(kind);
  });
});
