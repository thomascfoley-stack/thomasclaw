import { describe, expect, it } from "vitest";
import {
  changedOfficeBots,
  newOfficeLines,
  officeBotHydraId,
  renderOfficeBotDocument,
  renderOfficeLineDocument,
} from "./hydra-mirror";
import type { OfficeBot } from "./office-bot.schema";

const bot: OfficeBot = {
  id: "feed:gus",
  source: "feed",
  kind: "agent",
  name: "Gus",
  team: "GTM",
  role: "Runs outbound",
  status: "waiting",
  currentTask: "Loading InMails",
  lastActiveAt: "2026-10-27T23:00:00.000Z",
  waitingOn: [
    {
      item: "Approve the re-adds with jane@acme.com",
      since: "2026-10-27T22:00:00.000Z",
    },
  ],
  recentActivity: [
    { at: "2026-10-27T23:00:00.000Z", text: "Loaded 81 InMails" },
  ],
  action: null,
};

describe("officeBotHydraId", () => {
  it("is stable per feed and bot", () => {
    expect(officeBotHydraId("f1", "feed:gus")).toBe(
      officeBotHydraId("f1", "feed:gus"),
    );
    expect(officeBotHydraId("f1", "feed:gus")).not.toBe(
      officeBotHydraId("f2", "feed:gus"),
    );
    expect(officeBotHydraId("f1", "feed:gus")).toMatch(/^office_[0-9a-f]{32}$/);
  });
});

describe("renderOfficeBotDocument", () => {
  it("writes the bot's state as text with a people tag", () => {
    const doc = renderOfficeBotDocument({
      feedId: "f1",
      feedName: "Grok Bot",
      bot,
      receivedAt: new Date("2026-10-27T23:05:00Z"),
    });
    expect(doc.type).toBe("office_bot");
    expect(doc.title).toBe("Gus (GTM) on Grok Bot");
    expect(doc.text).toContain(
      "Status: waiting on you, as of 2026-10-27 23:05 UTC.",
    );
    expect(doc.text).toContain(
      "- Approve the re-adds with jane@acme.com (since 2026-10-27 22:00 UTC)",
    );
    expect(doc.text).toContain("- 2026-10-27 23:00 UTC: Loaded 81 InMails");
    expect(doc.additionalMetadata?.entity).toBe("office_bot");
    expect(doc.additionalMetadata?.people).toContain("jane@acme.com");
  });
});

describe("changedOfficeBots", () => {
  it("returns new and changed bots only", () => {
    const moved = { ...bot, status: "working" as const };
    const added = { ...bot, id: "feed:sally", name: "Sally" };
    expect(changedOfficeBots([bot], [bot])).toEqual([]);
    expect(changedOfficeBots([bot], [moved, added]).map((b) => b.id)).toEqual([
      "feed:gus",
      "feed:sally",
    ]);
  });
});

describe("newOfficeLines", () => {
  it("returns only activity lines and waiting items not seen before", () => {
    const later = {
      ...bot,
      recentActivity: [
        { at: "2026-10-28T01:00:00.000Z", text: "Sent 81 InMails" },
        ...bot.recentActivity,
      ],
    };
    const lines = newOfficeLines([bot], [later]);
    expect(lines.map((l) => [l.kind, l.text])).toEqual([
      ["activity", "Sent 81 InMails"],
    ]);
    expect(newOfficeLines([], [bot]).map((l) => l.kind)).toEqual([
      "activity",
      "waiting",
    ]);
  });

  it("gives each line a stable id and says who is waiting on the owner", () => {
    const [activity, waiting] = newOfficeLines([], [bot]);
    const a = renderOfficeLineDocument({
      feedId: "f1",
      feedName: "Grok Bot",
      line: activity!,
      receivedAt: new Date("2026-10-28T00:00:00Z"),
    });
    const again = renderOfficeLineDocument({
      feedId: "f1",
      feedName: "Grok Bot",
      line: activity!,
      receivedAt: new Date("2026-10-29T00:00:00Z"),
    });
    expect(a.id).toBe(again.id);
    expect(a.id).toMatch(/^office_line_[0-9a-f]{32}$/);
    const w = renderOfficeLineDocument({
      feedId: "f1",
      feedName: "Grok Bot",
      line: waiting!,
      receivedAt: new Date("2026-10-28T00:00:00Z"),
    });
    expect(w.type).toBe("office_waiting");
    expect(w.text).toContain("is waiting on the owner: Approve the re-adds");
    expect(w.additionalMetadata?.people).toContain("jane@acme.com");
  });
});
