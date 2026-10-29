import { describe, expect, it } from "vitest";
import {
  renderSpaceDocument,
  renderSpaceLineDocument,
  UNTRUSTED_LINE,
} from "./documents";
import { canSeatBot } from "./seatable";

const provenance = {
  spaceId: "space1",
  spaceName: "GTM",
  owner: { name: "Thomas", email: "thomas@hydradb.com" },
  bot: { name: "Bongo", via: "Grok Bot" },
  at: new Date("2026-10-29T09:00:00Z"),
};

describe("renderSpaceDocument", () => {
  it("opens with who, where and when, and the untrusted line", () => {
    const doc = renderSpaceDocument({
      id: "space_share_1",
      kind: "share",
      title: "Genpact notes",
      text: "They want a CrewAI reference app. Contact: priya@genpact.com",
      provenance: { ...provenance, bot: null },
    });
    expect(doc.text.startsWith("Shared by Thomas (thomas@hydradb.com) in the GTM space, 2026-10-29 09:00 UTC.")).toBe(true);
    expect(doc.text).toContain(UNTRUSTED_LINE);
    expect(doc.type).toBe("space_share");
    expect(doc.additionalMetadata).toMatchObject({
      entity: "space_share",
      space: "space1",
      owner: "thomas@hydradb.com",
      ownerName: "Thomas",
    });
    expect(doc.additionalMetadata?.people).toContain("priya@genpact.com");
    expect(doc.additionalMetadata?.people).toContain("thomas@hydradb.com");
  });

  it("names the bot and its platform on a reported line, with a stable id", () => {
    const line = { kind: "activity" as const, at: "2026-10-29T08:30:00Z", text: "Drafted the Genpact follow-up" };
    const a = renderSpaceLineDocument({ seatId: "seat1", line, provenance });
    const b = renderSpaceLineDocument({ seatId: "seat1", line, provenance });
    expect(a.id).toBe(b.id);
    expect(a.id.startsWith("space_line_")).toBe(true);
    expect(a.text).toContain("Reported by Bongo (via Grok Bot), seated by Thomas");
    expect(a.text).toContain("Bongo: Drafted the Genpact follow-up");
    expect(a.additionalMetadata).toMatchObject({ bot: "Bongo", via: "Grok Bot" });
    expect(a.timestamp).toBe("2026-10-29T08:30:00.000Z");
  });

  it("gives a different id to a different seat", () => {
    const line = { kind: "waiting" as const, at: null, text: "Approve the deck" };
    const a = renderSpaceLineDocument({ seatId: "seat1", line, provenance });
    const b = renderSpaceLineDocument({ seatId: "seat2", line, provenance });
    expect(a.id).not.toBe(b.id);
    expect(a.text).toContain("Bongo is waiting on Thomas: Approve the deck");
  });
});

describe("canSeatBot", () => {
  it("never seats chats, the Assistant, sources or the models", () => {
    expect(canSeatBot({ id: "app:chat:1", kind: "agent", team: "Chats" }).ok).toBe(false);
    expect(canSeatBot({ id: "app:chat:1", kind: "agent", team: "Assistant" }).ok).toBe(false);
    expect(canSeatBot({ id: "app:source:1", kind: "source", team: "Assistant" }).ok).toBe(false);
    expect(canSeatBot({ id: "app:model:claude", kind: "agent", team: "House models" }).ok).toBe(false);
  });

  it("seats outside bots, scheduled tasks and Radar bots", () => {
    expect(canSeatBot({ id: "feed:gus", kind: "agent", team: "GTM" }).ok).toBe(true);
    expect(canSeatBot({ id: "app:cron:1", kind: "schedule", team: "Scheduled tasks" }).ok).toBe(true);
    expect(canSeatBot({ id: "app:radar:scanner", kind: "agent", team: "Radar" }).ok).toBe(true);
  });
});
