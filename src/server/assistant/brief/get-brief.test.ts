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
  consent: vi.fn(),
  resolveModel: vi.fn(),
  generateText: vi.fn(),
}));
vi.mock("~/server/clients/db", () => ({
  db: { user: { findUnique: mocks.user } },
}));
vi.mock("~/server/clients/composio", () => ({
  getComposioForUser: mocks.context,
}));
vi.mock("./sorting-consent", () => ({ getSortingConsent: mocks.consent }));
vi.mock("~/server/api/routers/trustclaw/agent/resolve-model", () => ({
  resolveAgentModel: mocks.resolveModel,
}));
vi.mock("ai", () => ({ generateText: mocks.generateText }));
import { getAssistantBrief } from "./get-brief";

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
  mocks.consent.mockResolvedValue({
    instanceId: "instance_a",
    userName: "Owner Example",
    currentModel: "house/kimi-k3",
    granted: null,
    active: false,
  });
  mocks.resolveModel.mockResolvedValue({ modelId: "resolved" });
  setupResponses();
});

function allowSorting() {
  mocks.consent.mockResolvedValue({
    instanceId: "instance_a",
    userName: "Owner Example",
    currentModel: "house/kimi-k3",
    granted: { at: "2026-03-08T10:00:00.000Z", model: "house/kimi-k3" },
    active: true,
  });
}
afterEach(() => vi.useRealTimers());

describe("getAssistantBrief", () => {
  it("only executes fixed read tools scoped to the caller's connection and mailbox identity", async () => {
    const result = await getAssistantBrief("user_a");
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
        tainted: true,
      },
    ]);
    expect(result.mail.sorting).toEqual({
      model: null,
      notice: null,
      byRules: 0,
      byModel: 0,
      failed: 0,
    });
    expect(mocks.resolveModel).not.toHaveBeenCalled();
    expect(mocks.generateText).not.toHaveBeenCalled();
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

  it("sorts with the consented model and binds its verdict to the message", async () => {
    allowSorting();
    setupResponses({
      message: {
        ...metadata,
        snippet: "Can you confirm &amp; sign today?\u0007",
        payload: {
          headers: [
            headers[0]!,
            { name: "To", value: "team@example.com" },
            { name: "Cc", value: "Owner <mailbox@example.com>" },
            headers[2]!,
          ],
        },
      },
    });
    mocks.generateText.mockResolvedValue({
      text: '```json\n{"verdict": "needs_you", "reason": "Sender asks the owner to sign today."}\n```',
    });
    const result = await getAssistantBrief("user_a");
    expect(mocks.resolveModel).toHaveBeenCalledWith(
      "instance_a",
      "house/kimi-k3",
    );
    const call = mocks.generateText.mock.calls[0]?.[0] as {
      prompt: string;
      maxRetries: number;
      abortSignal: AbortSignal;
    };
    expect(call.maxRetries).toBe(0);
    expect(call.abortSignal).toBeInstanceOf(AbortSignal);
    expect(call.prompt).toContain(
      "You sort incoming email for Owner Example <mailbox@example.com>.",
    );
    expect(call.prompt).toContain(
      'From: "Sender, Example" <sender@example.com>',
    );
    expect(call.prompt).toContain(
      "(Owner Example is copied, not a direct recipient.)",
    );
    expect(call.prompt).toContain("Can you confirm &amp; sign today?");
    expect(result.mail.items[0]).toMatchObject({
      id: "abc123",
      verdict: "needs_you",
      reason: "Sender asks the owner to sign today.",
      decidedBy: "model:house/kimi-k3",
    });
    expect(result.mail.sorting).toMatchObject({
      model: "house/kimi-k3",
      byModel: 1,
      failed: 0,
      notice: null,
    });
  });

  it("settles obvious mail by rule without a model call and lists needs you first", async () => {
    allowSorting();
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
                : { ...metadata, id: "bbb222" },
          }
        : normal(slug, body),
    );
    mocks.generateText.mockResolvedValue({
      text: '{"verdict": "needs_you", "reason": "A direct question awaits an answer."}',
    });
    const result = await getAssistantBrief("user_a");
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
    expect(
      result.mail.items.map(({ id, verdict, decidedBy }) => ({
        id,
        verdict,
        decidedBy,
      })),
    ).toEqual([
      { id: "bbb222", verdict: "needs_you", decidedBy: "model:house/kimi-k3" },
      { id: "aaa111", verdict: "can_wait", decidedBy: "rule:category" },
    ]);
    expect(result.mail.sorting).toMatchObject({ byRules: 1, byModel: 1 });
  });

  it("shows a message the model could not sort under needs you, never hidden", async () => {
    allowSorting();
    mocks.generateText.mockResolvedValue({ text: "I think it can wait." });
    const result = await getAssistantBrief("user_a");
    expect(result.mail.items[0]).toMatchObject({
      verdict: "needs_you",
      reason: "Could not be sorted, so it is here to be safe.",
      decidedBy: "error",
    });
    expect(result.mail.sorting).toMatchObject({
      failed: 1,
      notice:
        "1 of 1 messages could not be sorted. They are listed under needs you.",
    });
  });

  it("falls back to rules only, and says so, when the consented model cannot be resolved", async () => {
    allowSorting();
    mocks.resolveModel.mockRejectedValue(new Error("no key: sk-secret"));
    const result = await getAssistantBrief("user_a");
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(result.mail.items[0]).toMatchObject({ verdict: "not_sorted" });
    expect(result.mail.sorting.model).toBeNull();
    expect(result.mail.sorting.notice).toContain(
      "house/kimi-k3 could not be used",
    );
    expect(JSON.stringify(result)).not.toContain("sk-secret");
  });

  it("does not sort when consent is for a different model or cannot be read", async () => {
    mocks.consent.mockResolvedValue({
      instanceId: "instance_a",
      userName: "Owner Example",
      currentModel: "claude-sonnet-5-5",
      granted: { at: "2026-03-08T10:00:00.000Z", model: "house/kimi-k3" },
      active: false,
    });
    expect((await getAssistantBrief("user_a")).mail.items[0]?.verdict).toBe(
      "not_sorted",
    );
    mocks.consent.mockRejectedValue(new Error("db down"));
    const result = await getAssistantBrief("user_a");
    expect(result.mail.status).toBe("ready");
    expect(result.mail.items[0]?.verdict).toBe("not_sorted");
    expect(mocks.generateText).not.toHaveBeenCalled();
  });

  it("uses the saved timezone and a DST-correct calendar day", async () => {
    const result = await getAssistantBrief("user_a");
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
    const result = await getAssistantBrief("user_a");
    expect(result.mail).toMatchObject({ status: "ready", items: [] });
    expect(result.meetings).toMatchObject({ status: "ready", items: [] });
    mocks.context.mockRejectedValue(new Error("secret provider response"));
    const unavailable = await getAssistantBrief("user_a");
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
    const result = await getAssistantBrief("user_a");
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(result.mail.status).toBe("unavailable");
    expect(result.meetings.status).toBe("unavailable");
  });

  it("keeps Calendar available when Gmail fails and never echoes provider errors", async () => {
    setupResponses({ profile: { emailAddress: "not an address" } });
    const result = await getAssistantBrief("user_a");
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
    const result = await getAssistantBrief("user_a");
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
      const result = await getAssistantBrief("user_a");
      expect(result.mail).toMatchObject({ status: "partial", items: [] });
    },
  );

  it("never turns malformed wrapped responses into a successful empty list", async () => {
    setupResponses({
      mail: { response_data: { messages: "invalid" } },
      calendar: { data: { items: "invalid" } },
    });
    const result = await getAssistantBrief("user_a");
    expect(result.mail.status).toBe("unavailable");
    expect(result.meetings.status).toBe("unavailable");
  });

  it("displays UTC when the saved timezone is unsupported", async () => {
    mocks.user.mockResolvedValue({ timezone: "not-a-timezone" });
    const result = await getAssistantBrief("user_a");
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
    const result = await getAssistantBrief("user_a");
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
    const pending = getAssistantBrief("user_a");
    await vi.advanceTimersByTimeAsync(15_001);
    const result = await pending;
    expect(result.mail.status).toBe("unavailable");
    expect(result.meetings.status).toBe("ready");
  });
});
