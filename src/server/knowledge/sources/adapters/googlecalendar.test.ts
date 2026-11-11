import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { SourceReadError, type SourceReader } from "../composio-reader";
import {
  calendarCheckpoint,
  googleCalendarAdapter,
  normalizeCalendarEvent,
} from "./googlecalendar";

function fakeReader(respond: (args: Record<string, unknown>) => object) {
  const calls: Record<string, unknown>[] = [];
  const reader: SourceReader = {
    accountId: "ca_cal",
    async execute<T>(
      _slug: string,
      args: Record<string, unknown>,
      schema: z.ZodType<T, z.ZodTypeDef, object>,
    ): Promise<T> {
      calls.push(args);
      return schema.parse(respond(args));
    },
  };
  return { reader, calls };
}

const now = new Date("2026-10-21T20:00:00Z");
const base = {
  backfillDays: 14,
  exclusions: { labels: [], senders: [], channels: [] },
  now,
  timezone: "America/Los_Angeles",
};

const event = {
  id: "ev1",
  status: "confirmed",
  summary: "Design review",
  description: "Bring the mockups.",
  location: "Room 4",
  start: { dateTime: "2026-10-22T10:00:00-07:00" },
  end: { dateTime: "2026-10-22T11:00:00-07:00" },
  updated: "2026-10-20T00:00:00.000Z",
  htmlLink: "https://calendar.google.com/calendar/event?eid=abc",
  organizer: { email: "lead@example.com", displayName: "Lead" },
  attendees: [
    { email: "me@example.com", self: true, responseStatus: "accepted" },
    { email: "pm@example.com", displayName: "PM", responseStatus: "tentative" },
  ],
};

describe("normalizeCalendarEvent", () => {
  it("renders a structured, local-time description with attendees", () => {
    const item = normalizeCalendarEvent(event, "America/Los_Angeles");
    expect(item.externalId).toBe("ev1");
    expect(item.title).toBe("Design review");
    expect(item.version).toBe("2026-10-20T00:00:00.000Z");
    expect(item.url).toBe("https://calendar.google.com/calendar/event?eid=abc");
    expect(item.text).toContain(
      "When: 2026-10-22 10:00 PDT to 2026-10-22 11:00 PDT",
    );
    expect(item.text).toContain("Where: Room 4");
    expect(item.text).toContain("Organizer: Lead <lead@example.com>");
    expect(item.text).toContain("PM <pm@example.com> (tentative)");
    expect(item.text.endsWith("Bring the mockups.")).toBe(true);
    expect(item.occurredAt?.toISOString()).toBe("2026-10-22T17:00:00.000Z");
    expect(item.metadata.organizer).toBe("lead@example.com");
    expect(item.text).toContain("me@example.com (me) (accepted)");
    expect(item.metadata.people).toBe(
      "lead@example.com,me@example.com,pm@example.com",
    );
  });

  it("rejects links that are not calendar.google.com", () => {
    const item = normalizeCalendarEvent(
      { ...event, htmlLink: "https://evil.example.com/x" },
      "UTC",
    );
    expect(item.url).toBeNull();
  });

  it("formats all-day events by date", () => {
    const item = normalizeCalendarEvent(
      { ...event, start: { date: "2026-10-25" }, end: { date: "2026-10-26" } },
      "UTC",
    );
    expect(item.text).toContain("When: 2026-10-25 to 2026-10-26 (all day)");
  });
});

describe("googleCalendarAdapter.fetchPage", () => {
  it("does a windowed full read first and stores the sync token at the end", async () => {
    const { reader, calls } = fakeReader(() => ({
      items: [event, { ...event, id: "ev2", status: "cancelled" }],
      nextSyncToken: "sync-1",
    }));
    const page = await googleCalendarAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: null,
    });
    expect(calls[0]!.calendarId).toBe("primary");
    expect(calls[0]!.showDeleted).toBe(true);
    expect(calls[0]!.singleEvents).toBe(true);
    expect(calls[0]!.timeMin).toBe("2026-10-07T20:00:00.000Z");
    expect(calls[0]!.syncToken).toBeUndefined();
    expect(page.items.map((item) => item.externalId)).toEqual(["ev1"]);
    expect(page.deletedExternalIds).toEqual(["ev2"]);
    expect(page.passCompleted).toBe(true);
    expect(calendarCheckpoint.parse(page.checkpoint)).toEqual({
      v: 1,
      syncToken: "sync-1",
      pageToken: null,
    });
  });

  it("pages within a pass and then syncs incrementally with the token", async () => {
    const { reader, calls } = fakeReader((args) =>
      args.pageToken
        ? { items: [], nextSyncToken: "sync-2" }
        : { items: [event], nextPageToken: "p2" },
    );
    const first = await googleCalendarAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: { v: 1, syncToken: "sync-1", pageToken: null },
    });
    expect(calls[0]!.syncToken).toBe("sync-1");
    expect(calls[0]!.timeMin).toBeUndefined();
    expect(first.hasMore).toBe(true);
    expect(calendarCheckpoint.parse(first.checkpoint).pageToken).toBe("p2");

    const second = await googleCalendarAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: first.checkpoint,
    });
    expect(calls[1]!.pageToken).toBe("p2");
    expect(second.passCompleted).toBe(true);
    expect(calendarCheckpoint.parse(second.checkpoint)).toEqual({
      v: 1,
      syncToken: "sync-2",
      pageToken: null,
    });
  });

  it("drops an expired sync token and reports the full re-read", async () => {
    const { reader } = fakeReader(() => {
      throw new SourceReadError("410 Gone: fullSyncRequired", "rejected");
    });
    const page = await googleCalendarAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: { v: 1, syncToken: "stale", pageToken: null },
    });
    expect(page.hasMore).toBe(true);
    expect(page.notices.join(" ")).toMatch(/sync token expired/);
    expect(calendarCheckpoint.parse(page.checkpoint).syncToken).toBeNull();
  });

  it("treats a self-declined event as removed", async () => {
    const { reader } = fakeReader(() => ({
      items: [
        {
          ...event,
          id: "ev3",
          attendees: [
            { email: "me@example.com", self: true, responseStatus: "declined" },
          ],
        },
      ],
      nextSyncToken: "s",
    }));
    const page = await googleCalendarAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: null,
    });
    expect(page.items).toEqual([]);
    expect(page.deletedExternalIds).toEqual(["ev3"]);
  });
});
