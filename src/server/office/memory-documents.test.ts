import { describe, expect, it } from "vitest";
import { memoryItemHydraId, renderMemoryItemDocument } from "./memory-documents";
import type { MemoryItem } from "./memory-payload";

const item: MemoryItem = {
  id: "msg-1",
  bot: "Gus",
  room: "Outbound",
  kind: "message",
  at: "2026-10-29T16:00:00.000Z",
  author: "Thomas",
  text: "Brief the room on Linear. Contact: priya@globex.example",
  url: null,
};
const receivedAt = new Date("2026-10-29T17:00:00Z");

describe("renderMemoryItemDocument", () => {
  it("says where and when, keeps the item's own time and tags the people", () => {
    const doc = renderMemoryItemDocument({
      userId: "u1",
      platform: "Grok Bot",
      item,
      receivedAt,
    });
    expect(doc.text.startsWith("Grok Bot message, Gus in Outbound, from Thomas, 2026-10-29 16:00 UTC.")).toBe(true);
    expect(doc.text).toContain("Brief the room on Linear");
    expect(doc.type).toBe("grok_bot_message");
    expect(doc.timestamp).toBe("2026-10-29T16:00:00.000Z");
    expect(doc.additionalMetadata).toMatchObject({
      entity: "agent_message",
      platform: "Grok Bot",
      bot: "Gus",
      room: "Outbound",
      kind: "message",
    });
    expect(doc.additionalMetadata?.people).toContain("priya@globex.example");
  });

  it("falls back to the push time when the item has none", () => {
    const doc = renderMemoryItemDocument({
      userId: "u1",
      platform: "Grok Bot",
      item: { ...item, at: null, room: null, author: null },
      receivedAt,
    });
    expect(doc.timestamp).toBe(receivedAt.toISOString());
    expect(doc.text.startsWith("Grok Bot message, Gus, 2026-10-29 17:00 UTC.")).toBe(true);
    expect(doc.additionalMetadata).not.toHaveProperty("room");
  });
});

describe("memoryItemHydraId", () => {
  it("is stable for the same sender id, so a repeat replaces", () => {
    expect(memoryItemHydraId("u1", item)).toBe(
      memoryItemHydraId("u1", { ...item, text: "edited" }),
    );
  });

  it("differs by owner and by bot", () => {
    expect(memoryItemHydraId("u1", item)).not.toBe(memoryItemHydraId("u2", item));
    expect(memoryItemHydraId("u1", item)).not.toBe(
      memoryItemHydraId("u1", { ...item, bot: "Sally" }),
    );
  });

  it("hashes the content when the sender gave no id, so identical repeats still collapse", () => {
    const anonymous = { ...item, id: null };
    expect(memoryItemHydraId("u1", anonymous)).toBe(
      memoryItemHydraId("u1", { ...anonymous }),
    );
    expect(memoryItemHydraId("u1", anonymous)).not.toBe(
      memoryItemHydraId("u1", { ...anonymous, text: "different" }),
    );
  });
});
