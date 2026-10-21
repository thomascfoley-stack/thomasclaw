import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  context: vi.fn(),
  create: vi.fn(),
  toolkits: vi.fn(),
  execute: vi.fn<
    (
      slug: string,
      body: {
        userId: string;
        connectedAccountId: string;
        arguments: Record<string, string | number | boolean>;
      },
    ) => Promise<{ successful: boolean; data: object }>
  >(),
}));
vi.mock("~/server/clients/db", () => ({
  db: { user: { findUnique: mocks.user } },
}));
vi.mock("~/server/clients/composio", () => ({
  getComposioForUser: mocks.context,
}));
import { gatherPrepSources } from "./sources";

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");

const event = {
  id: "event-1",
  summary: "Roadmap sync",
  description: "Agenda:\n- pricing",
  location: "Room 4",
  start: { dateTime: "2026-03-08T10:00:00-07:00" },
  end: { dateTime: "2026-03-08T11:00:00-07:00" },
  htmlLink: "https://calendar.google.com/calendar/event?eid=test",
  organizer: { email: "sam@example.com", displayName: "Sam" },
  attendees: [
    { email: "mailbox@example.com", self: true, responseStatus: "accepted" },
    { email: "sam@example.com", displayName: "Sam" },
    { email: "not-an-address" },
    { displayName: "No address" },
  ],
};
const message = (id: string, from: string) => ({
  id,
  threadId: "thread-1",
  labelIds: ["INBOX"],
  snippet: "snippet",
  payload: {
    mimeType: "multipart/alternative",
    headers: [
      { name: "From", value: `Sam <${from}>` },
      { name: "Subject", value: "Re: Roadmap" },
      { name: "Date", value: "Sat, 07 Mar 2026 09:00:00 -0800" },
    ],
    parts: [
      { mimeType: "text/plain", body: { data: b64("Can we cover pricing?") } },
    ],
  },
});

function respond(
  options: {
    calendar?: object;
    mail?: object;
    message?: (id: string) => object;
  } = {},
) {
  mocks.execute.mockImplementation(async (slug, body) => ({
    successful: true,
    data:
      slug === "GMAIL_GET_PROFILE"
        ? { emailAddress: "mailbox@example.com" }
        : slug === "GMAIL_FETCH_EMAILS"
          ? (options.mail ?? { messages: [{ id: "abc123" }] })
          : slug === "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID"
            ? (
                options.message ??
                ((id: string) => message(id, "sam@example.com"))
              )(String(body.arguments.message_id))
            : (options.calendar ?? { items: [event] }),
  }));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-03-08T18:00:00Z"));
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ timezone: "America/Los_Angeles" });
  mocks.context.mockResolvedValue({
    client: { create: mocks.create, tools: { execute: mocks.execute } },
    composioUserId: "trustclaw_user_a",
    instanceId: "instance_a",
  });
  mocks.create.mockResolvedValue({ toolkits: mocks.toolkits });
  mocks.toolkits.mockResolvedValue({
    items: [
      {
        slug: "gmail",
        connection: { isActive: true, connectedAccount: { id: "ca_mail_a" } },
      },
      {
        slug: "googlecalendar",
        connection: {
          isActive: true,
          connectedAccount: { id: "ca_calendar_a" },
        },
      },
    ],
  });
  respond();
});
afterEach(() => vi.useRealTimers());

describe("gatherPrepSources", () => {
  it("reads today's events with prep fields, then bounded mail for external attendees", async () => {
    const result = await gatherPrepSources("user_a");
    expect(result.events).toMatchObject({ status: "ready", notice: null });
    expect(result.events.items).toEqual([
      {
        id: "event-1",
        title: "Roadmap sync",
        start: "2026-03-08T17:00:00.000Z",
        end: "2026-03-08T18:00:00.000Z",
        allDay: false,
        url: "https://calendar.google.com/calendar/event?eid=test",
        description: "Agenda: - pricing",
        location: "Room 4",
        organizer: { name: "Sam", email: "sam@example.com" },
        attendees: [{ name: "Sam", email: "sam@example.com" }],
      },
    ]);
    expect(result.mail).toMatchObject({ status: "ready", notice: null });
    expect(result.mail.items).toEqual([
      {
        id: "abc123",
        subject: "Re: Roadmap",
        from: "sam@example.com",
        date: "2026-03-07T17:00:00.000Z",
        excerpt: "Can we cover pricing?",
        url: "https://mail.google.com/mail/u/?authuser=mailbox%40example.com#all/abc123",
        eventIds: ["event-1"],
      },
    ]);
    const calls = mocks.execute.mock.calls;
    expect(calls.map(([slug]) => slug)).toEqual([
      "GOOGLECALENDAR_EVENTS_LIST",
      "GMAIL_GET_PROFILE",
      "GMAIL_FETCH_EMAILS",
      "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
    ]);
    for (const [slug, body] of calls) {
      expect(body.userId).toBe("trustclaw_user_a");
      expect(body.connectedAccountId).toBe(
        slug === "GOOGLECALENDAR_EVENTS_LIST" ? "ca_calendar_a" : "ca_mail_a",
      );
    }
    expect(String(calls[0]?.[1].arguments.fields)).toContain("description");
    expect(calls[2]?.[1].arguments).toMatchObject({
      query: "newer_than:14d (from:sam@example.com OR to:sam@example.com)",
      max_results: 3,
      ids_only: true,
      include_spam_trash: false,
    });
    expect(calls[3]?.[1].arguments).toMatchObject({
      message_id: "abc123",
      format: "full",
    });
  });

  it("skips mail lookups for events with no external people and never searches the own address", async () => {
    respond({
      calendar: {
        items: [
          {
            ...event,
            organizer: { email: "mailbox@example.com", self: true },
            attendees: [{ email: "mailbox@example.com", self: true }],
          },
        ],
      },
    });
    const result = await gatherPrepSources("user_a");
    expect(result.events.items[0]?.organizer).toBeNull();
    expect(result.mail).toMatchObject({ status: "ready", items: [] });
    expect(mocks.execute.mock.calls.map(([slug]) => slug)).not.toContain(
      "GMAIL_FETCH_EMAILS",
    );
  });

  it("keeps events usable when Gmail is disconnected, and marks unreadable mail as partial", async () => {
    mocks.toolkits.mockResolvedValue({
      items: [
        { slug: "gmail", connection: { isActive: false } },
        {
          slug: "googlecalendar",
          connection: {
            isActive: true,
            connectedAccount: { id: "ca_calendar_a" },
          },
        },
      ],
    });
    const noMail = await gatherPrepSources("user_a");
    expect(noMail.events.status).toBe("ready");
    expect(noMail.mail.status).toBe("unavailable");

    mocks.toolkits.mockResolvedValue({
      items: [
        {
          slug: "gmail",
          connection: { isActive: true, connectedAccount: { id: "ca_mail_a" } },
        },
        {
          slug: "googlecalendar",
          connection: {
            isActive: true,
            connectedAccount: { id: "ca_calendar_a" },
          },
        },
      ],
    });
    respond({
      message: () => ({ id: "other", labelIds: [], payload: { headers: [] } }),
    });
    const partial = await gatherPrepSources("user_a");
    expect(partial.mail).toMatchObject({ status: "partial", items: [] });
    expect(partial.events.status).toBe("ready");
  });

  it("dedupes a message shared by two events and links it to both", async () => {
    respond({
      calendar: {
        items: [event, { ...event, id: "event-2", summary: "Follow-up" }],
      },
    });
    const result = await gatherPrepSources("user_a");
    expect(result.mail.items).toHaveLength(1);
    expect(result.mail.items[0]?.eventIds).toEqual(["event-1", "event-2"]);
    expect(
      mocks.execute.mock.calls.filter(
        ([slug]) => slug === "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
      ),
    ).toHaveLength(1);
  });

  it("returns both sources unavailable, content-free, when the provider context fails", async () => {
    mocks.context.mockRejectedValue(new Error("secret provider response"));
    const result = await gatherPrepSources("user_a");
    expect(result.events.status).toBe("unavailable");
    expect(result.mail.status).toBe("unavailable");
    expect(JSON.stringify(result)).not.toContain("secret provider response");
  });
});
