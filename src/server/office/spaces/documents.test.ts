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
  owner: { name: "Ana", email: "ana@example.test" },
  bot: { name: "Bongo", via: "Grok Bot" },
  at: new Date("2026-10-29T09:00:00Z"),
};

describe("renderSpaceDocument", () => {
  it("opens with who, where and when, and the untrusted line", () => {
    const doc = renderSpaceDocument({
      id: "space_share_1",
      kind: "share",
      title: "Globex notes",
      text: "They want a CrewAI reference app. Contact: priya@globex.example",
      provenance: { ...provenance, bot: null },
    });
    expect(doc.text.startsWith("Shared by Ana in the GTM space, 2026-10-29 09:00 UTC.")).toBe(true);
    expect(doc.text).toContain(UNTRUSTED_LINE);
    expect(doc.type).toBe("space_share");
    expect(doc.additionalMetadata).toMatchObject({
      entity: "space_share",
      space: "space1",
      owner: "ana@example.test",
      ownerName: "Ana",
    });
    expect(doc.additionalMetadata?.people).toContain("priya@globex.example");
    expect(doc.additionalMetadata?.people).toContain("ana@example.test");
  });

  it("gives the address to read only in the company's own space", () => {
    const share = (company: boolean) =>
      renderSpaceDocument({
        id: "space_share_1",
        kind: "share",
        title: "Notes",
        text: "Hello",
        provenance: { ...provenance, bot: null, company },
      }).text;
    expect(share(false)).not.toContain("ana@example.test");
    expect(share(true)).toContain("Shared by Ana (ana@example.test) in");
  });

  it("names the bot and its platform on a reported line, with a stable id", () => {
    const line = { kind: "activity" as const, at: "2026-10-29T08:30:00Z", text: "Drafted the Globex follow-up" };
    const a = renderSpaceLineDocument({ seatId: "seat1", line, provenance });
    const b = renderSpaceLineDocument({ seatId: "seat1", line, provenance });
    expect(a.id).toBe(b.id);
    expect(a.id.startsWith("space_line_")).toBe(true);
    expect(a.text).toContain("Reported by Bongo (via Grok Bot), seated by Ana");
    expect(a.text).toContain("Bongo: Drafted the Globex follow-up");
    expect(a.additionalMetadata).toMatchObject({ bot: "Bongo", via: "Grok Bot" });
    expect(a.timestamp).toBe("2026-10-29T08:30:00.000Z");
  });

  it("gives a different id to a different seat", () => {
    const line = { kind: "waiting" as const, at: null, text: "Approve the deck" };
    const a = renderSpaceLineDocument({ seatId: "seat1", line, provenance });
    const b = renderSpaceLineDocument({ seatId: "seat2", line, provenance });
    expect(a.id).not.toBe(b.id);
    expect(a.text).toContain("Bongo is waiting on Ana: Approve the deck");
  });
});

describe("canSeatBot", () => {
  it("never seats chats, sources or the models", () => {
    expect(canSeatBot({ id: "app:chat:1", kind: "agent", team: "Chats" }).ok).toBe(false);
    expect(canSeatBot({ id: "app:source:1", kind: "source", team: "Sources" }).ok).toBe(false);
    expect(canSeatBot({ id: "app:model:claude", kind: "agent", team: "Guests" }).ok).toBe(false);
  });

  it("seats outside bots, scheduled tasks and Radar bots", () => {
    expect(canSeatBot({ id: "feed:gus", kind: "agent", team: "GTM" }).ok).toBe(true);
    expect(canSeatBot({ id: "app:cron:1", kind: "schedule", team: "Scheduled tasks" }).ok).toBe(true);
    expect(canSeatBot({ id: "app:radar:scanner", kind: "agent", team: "Radar" }).ok).toBe(true);
  });
});
