import { describe, expect, it } from "vitest";
import { conversationGroup } from "./conversation-groups";

const now = new Date(2026, 10, 10, 15, 0);
const at = (daysAgo: number, hour = 9) =>
  new Date(2026, 10, 10 - daysAgo, hour, 0);

describe("conversationGroup", () => {
  it("groups by calendar day, not by 24 hours", () => {
    expect(conversationGroup(at(0, 0), now)).toBe("Today");
    expect(conversationGroup(at(1, 23), now)).toBe("Yesterday");
  });

  it("falls back to wider sections for older chats", () => {
    expect(conversationGroup(at(3), now)).toBe("This week");
    expect(conversationGroup(at(12), now)).toBe("This month");
    expect(conversationGroup(at(45), now)).toBe("Older");
  });

  it("treats a timestamp slightly in the future as today", () => {
    expect(conversationGroup(new Date(2026, 10, 10, 16, 0), now)).toBe("Today");
  });
});
