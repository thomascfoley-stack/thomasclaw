import { describe, expect, it } from "vitest";
import {
  MEMORY_TEXT_MAX,
  memoryPayload,
  normalizeMemoryItems,
} from "./memory-payload";

function parse(value: object) {
  const parsed = memoryPayload.safeParse(value);
  if (!parsed.success) throw new Error("expected a parsed payload");
  return normalizeMemoryItems(parsed.data);
}

describe("memory payload", () => {
  it("takes an items object or a bare array", () => {
    const item = { bot: "Gus", text: "Sent the Genpact follow-up" };
    expect(parse({ items: [item] }).items).toHaveLength(1);
    expect(parse([item]).items).toHaveLength(1);
  });

  it("keeps what is useful and defaults the rest", () => {
    const { items } = parse({
      items: [
        {
          id: 42,
          bot: " Gus ",
          room: "Outbound",
          kind: "FAILURE",
          at: "2026-10-29T09:00:00-07:00",
          author: "Gus",
          text: "  The restart was blocked  ",
        },
        { bot: "Sally", text: "hi", kind: "weird", at: "yesterday" },
      ],
    });
    expect(items[0]).toMatchObject({
      id: "42",
      bot: "Gus",
      room: "Outbound",
      kind: "failure",
      at: "2026-10-29T16:00:00.000Z",
      text: "The restart was blocked",
    });
    expect(items[1]).toMatchObject({ kind: "message", at: null, room: null });
  });

  it("drops items without a bot or text and counts them", () => {
    const { items, dropped } = parse({
      items: [
        { bot: "Gus", text: "ok" },
        { text: "no bot" },
        { bot: "Sally" },
        { bot: "Jim", text: "   " },
        "not an object",
        null,
      ],
    });
    expect(items).toHaveLength(1);
    expect(dropped).toBe(5);
  });

  it("clips very long text", () => {
    const { items } = parse({
      items: [{ bot: "Gus", text: "x".repeat(MEMORY_TEXT_MAX + 500) }],
    });
    expect(items[0]?.text).toHaveLength(MEMORY_TEXT_MAX);
    expect(items[0]?.text.endsWith("…")).toBe(true);
  });

  it("refuses a body that isn't an items list", () => {
    expect(memoryPayload.safeParse({ bots: [] }).success).toBe(false);
    expect(memoryPayload.safeParse("nope").success).toBe(false);
  });
});
