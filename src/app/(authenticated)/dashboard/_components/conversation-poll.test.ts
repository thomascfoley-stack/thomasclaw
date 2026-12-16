import { describe, expect, it } from "vitest";
import { conversationsPoll } from "./conversation-poll";

const chat = (minutesAgo: number | null) => ({
  activeRunStartedAt:
    minutesAgo === null ? null : new Date(Date.now() - minutesAgo * 60_000),
});

describe("conversationsPoll", () => {
  it("looks closely only while a chat has a live run", () => {
    expect(conversationsPoll([chat(null), chat(1)])).toBe(4000);
    expect(conversationsPoll([chat(null)])).toBe(60_000);
    expect(conversationsPoll([chat(6)])).toBe(60_000);
    expect(conversationsPoll(undefined)).toBe(60_000);
  });
});
