import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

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
import { getDailyBrief } from "./get-brief";

const headers = [
  { name: "From", value: '"Sender, Example" <sender@example.com>' },
  { name: "To", value: "Owner <mailbox@example.com>" },
  { name: "Subject", value: "Project check-in" },
];
const metadata = { id: "abc123", labelIds: ["INBOX"], payload: { headers } };
const event = {
  id: "event-1",
  summary: "Project review",
  start: { dateTime: "2026-03-08T10:00:00-07:00" },
  end: { dateTime: "2026-03-08T11:00:00-07:00" },
  htmlLink: "https://calendar.google.com/calendar/event?eid=test",
};

function setupResponses(
  options: {
    mail?: object;
    message?: object;
    calendar?: object;
    profile?: object;
  } = {},
) {
  mocks.execute.mockImplementation(async (slug: string) => ({
    successful: true,
    data:
      slug === "GMAIL_GET_PROFILE"
        ? (options.profile ?? { emailAddress: "mailbox@example.com" })
        : slug === "GMAIL_FETCH_EMAILS"
          ? (options.mail ?? { messages: [{ id: "abc123" }] })
          : slug === "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID"
            ? (options.message ?? metadata)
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
  setupResponses();
});

afterEach(() => vi.useRealTimers());

describe("getDailyBrief", () => {
  it("only executes fixed read tools scoped to the caller's connection and mailbox identity", async () => {
    const result = await getDailyBrief("user_a");
    expect(mocks.context).toHaveBeenCalledWith("user_a");
    expect(mocks.user).toHaveBeenCalledWith({
      where: { id: "user_a" },
      select: { timezone: true },
    });
    expect(mocks.create).toHaveBeenCalledWith("trustclaw_user_a", {});
    expect(result.mail.items).toEqual([
      {
        id: "abc123",
        from: "sender@example.com",
        subject: "Project check-in",
        url: "https://mail.google.com/mail/u/?authuser=mailbox%40example.com#all/abc123",
        verdict: "not_sorted",
        reason: null,
        decidedBy: null,
        snippet: null,
        tainted: true,
      },
    ]);
    expect(result.mail.sorting).toEqual({ byRules: 0, notSorted: 1 });
    expect(result.meetings.items[0]).toMatchObject({
      title: "Project review",
      tainted: true,
    });
    for (const [slug, body] of mocks.execute.mock.calls) {
      expect([
        "GMAIL_GET_PROFILE",
        "GMAIL_FETCH_EMAILS",
        "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
        "GOOGLECALENDAR_EVENTS_LIST",
      ]).toContain(slug);
      expect(body.userId).toBe("trustclaw_user_a");
      expect(body.connectedAccountId).toBe(
        slug === "GOOGLECALENDAR_EVENTS_LIST" ? "ca_calendar_a" : "ca_mail_a",
      );
    }
    expect(
      mocks.execute.mock.calls.find(
        ([slug]) => slug === "GMAIL_FETCH_EMAILS",
      )?.[1].arguments,
    ).toMatchObject({
      max_results: 25,
      ids_only: true,
      include_payload: false,
    });
    expect(mocks.execute).toHaveBeenCalledWith(
      "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
      expect.objectContaining({
        arguments: { user_id: "me", message_id: "abc123", format: "metadata" },
      }),
    );
  });

  it("settles obvious mail by rule and lists what is left unsorted first, with its snippet", async () => {
    setupResponses({
      mail: { messages: [{ id: "aaa111" }, { id: "bbb222" }] },
    });
    const normal = mocks.execute.getMockImplementation()!;
    mocks.execute.mockImplementation(async (slug, body) =>
      slug === "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID"
        ? {
            successful: true,
            data:
              body.arguments.message_id === "aaa111"
                ? {
                    ...metadata,
                    id: "aaa111",
                    labelIds: ["INBOX", "CATEGORY_PROMOTIONS"],
                  }
                : { ...metadata, id: "bbb222", snippet: "Can you sign today?" },
          }
        : normal(slug, body),
    );
    const result = await getDailyBrief("user_a");
    expect(
      result.mail.items.map(({ id, verdict, decidedBy, snippet }) => ({
        id,
        verdict,
        decidedBy,
        snippet,
      })),
    ).toEqual([
      {
        id: "bbb222",
        verdict: "not_sorted",
        decidedBy: null,
        snippet: "Can you sign today?",
      },
      {
        id: "aaa111",
        verdict: "can_wait",
        decidedBy: "rule:category",
        snippet: null,
      },
    ]);
    expect(result.mail.sorting).toEqual({ byRules: 1, notSorted: 1 });
  });

  it("uses the saved timezone and a DST-correct calendar day", async () => {
    const result = await getDailyBrief("user_a");
    expect(result.windowStart).toBe("2026-03-08T08:00:00.000Z");
    expect(result.windowEnd).toBe("2026-03-09T07:00:00.000Z");
    expect(
      mocks.execute.mock.calls.find(
        ([slug]) => slug === "GOOGLECALENDAR_EVENTS_LIST",
      )?.[1].arguments,
    ).toMatchObject({
      calendarId: "primary",
      timeMin: result.windowStart,
      timeMax: result.windowEnd,
      singleEvents: true,
      orderBy: "startTime",
      maxResults: 25,
    });
  });

  it("distinguishes confirmed empty sources from unavailable sources", async () => {
    setupResponses({ mail: {}, calendar: {} });
    const result = await getDailyBrief("user_a");
    expect(result.mail).toMatchObject({ status: "ready", items: [] });
    expect(result.meetings).toMatchObject({ status: "ready", items: [] });
    mocks.context.mockRejectedValue(new Error("secret provider response"));
    const unavailable = await getDailyBrief("user_a");
    expect(unavailable.mail.status).toBe("unavailable");
    expect(unavailable.meetings.status).toBe("unavailable");
    expect(JSON.stringify(unavailable)).not.toContain(
      "secret provider response",
    );
  });

  it("does not execute tools for missing, inactive, or unbound connections", async () => {
    mocks.toolkits.mockResolvedValue({
      items: [
        {
          slug: "gmail",
          connection: { isActive: false, connectedAccount: { id: "other" } },
        },
        { slug: "googlecalendar", connection: { isActive: true } },
      ],
    });
    const result = await getDailyBrief("user_a");
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(result.mail.status).toBe("unavailable");
    expect(result.meetings.status).toBe("unavailable");
  });

  it("keeps Calendar available when Gmail fails and never echoes provider errors", async () => {
    setupResponses({ profile: { emailAddress: "not an address" } });
    const result = await getDailyBrief("user_a");
    expect(result.mail.status).toBe("unavailable");
    expect(result.meetings.status).toBe("ready");
  });

  it("reports pagination and malformed records as partial rather than complete", async () => {
    setupResponses({
      mail: {
        data: {
          messages: [{ messageId: "abc123" }, { id: "abc123" }],
          nextPageToken: "next",
        },
      },
      calendar: {
        response_data: { items: [event, { id: "bad" }], nextPageToken: "next" },
      },
    });
    const result = await getDailyBrief("user_a");
    expect(result.mail.status).toBe("partial");
    expect(result.mail.items).toHaveLength(1);
    expect(result.meetings.status).toBe("partial");
    expect(result.meetings.items).toHaveLength(1);
  });

  it.each([
    { ...metadata, id: "def456" },
    {
      ...metadata,
      payload: { headers: [{ name: "From", value: "bad" }, headers[1]!] },
    },
    { ...metadata, payload: { headers: [headers[0]!] } },
    {
      ...metadata,
      payload: {
        headers: [
          headers[0]!,
          { name: "To", value: '"Unclosed <mailbox@example.com>' },
        ],
      },
    },
    {
      ...metadata,
      payload: {
        headers: [
          headers[0]!,
          ...Array.from({ length: 6 }, () => ({
            name: "To",
            value: "a@example.com,".repeat(250) + "mailbox@example.com",
          })),
        ],
      },
    },
  ])(
    "skips unsupported or mismatched metadata without inventing a candidate",
    async (message) => {
      setupResponses({ message });
      const result = await getDailyBrief("user_a");
      expect(result.mail).toMatchObject({ status: "partial", items: [] });
    },
  );

  it("never turns malformed wrapped responses into a successful empty list", async () => {
    setupResponses({
      mail: { response_data: { messages: "invalid" } },
      calendar: { data: { items: "invalid" } },
    });
    const result = await getDailyBrief("user_a");
    expect(result.mail.status).toBe("unavailable");
    expect(result.meetings.status).toBe("unavailable");
  });

  it("displays UTC when the saved timezone is unsupported", async () => {
    mocks.user.mockResolvedValue({ timezone: "not-a-timezone" });
    const result = await getDailyBrief("user_a");
    expect(result.timezone).toBe("UTC");
    expect(result.windowStart).toBe("2026-03-08T00:00:00.000Z");
  });

  it("drops cancellations, declined, duplicate and out-of-window events and rejects unsafe source URLs", async () => {
    setupResponses({
      calendar: {
        items: [
          { ...event, htmlLink: "javascript:alert(1)" },
          event,
          { ...event, id: "cancelled", status: "cancelled" },
          {
            ...event,
            id: "declined",
            attendees: [{ self: true, responseStatus: "declined" }],
          },
          {
            ...event,
            id: "old",
            start: { date: "2026-03-07" },
            end: { date: "2026-03-08" },
          },
          {
            ...event,
            id: "all-day",
            start: { date: "2026-03-08" },
            end: { date: "2026-03-09" },
            htmlLink: "https://calendar.google.com.attacker.test/event",
          },
        ],
      },
    });
    const result = await getDailyBrief("user_a");
    expect(result.meetings.items).toHaveLength(2);
    expect(result.meetings.items[0]?.url).toBeNull();
    expect(result.meetings.items[1]).toMatchObject({
      id: "all-day",
      allDay: true,
      start: "2026-03-08",
      url: null,
    });
  });

  it("bounds hung source reads and preserves the other section", async () => {
    const normal = mocks.execute.getMockImplementation()!;
    mocks.execute.mockImplementation((slug, body) =>
      slug === "GMAIL_GET_PROFILE"
        ? new Promise(() => undefined)
        : normal(slug, body),
    );
    const pending = getDailyBrief("user_a");
    await vi.advanceTimersByTimeAsync(15_001);
    const result = await pending;
    expect(result.mail.status).toBe("unavailable");
    expect(result.meetings.status).toBe("ready");
  });
});
