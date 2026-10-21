import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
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
vi.mock("~/server/clients/composio", () => ({
  getComposioForUser: mocks.context,
}));
import { createReplyDraft } from "./create-reply-draft";

const input = {
  messageId: "abc123",
  subject: "Re: Project check-in",
  body: "Thanks, works for me.",
  confirm: true as const,
};

const source = {
  id: "abc123",
  threadId: "thread-9",
  labelIds: ["INBOX"],
  payload: {
    headers: [
      { name: "From", value: "Sender <sender@example.com>" },
      { name: "To", value: "mailbox@example.com" },
      { name: "Subject", value: "Project check-in" },
    ],
  },
};

const storedDraft = {
  id: "draft-1",
  message: {
    id: "feed01",
    threadId: "thread-9",
    labelIds: ["DRAFT"],
    payload: {
      headers: [
        { name: "To", value: "sender@example.com" },
        { name: "Subject", value: "Re: Project check-in" },
      ],
    },
  },
};

function respond(
  options: {
    source?: object;
    created?: () => Promise<object>;
    stored?: () => Promise<object>;
    profile?: object;
  } = {},
) {
  mocks.execute.mockImplementation(async (slug) => {
    return {
      successful: true,
      data:
        slug === "GMAIL_GET_PROFILE"
          ? (options.profile ?? { emailAddress: "mailbox@example.com" })
          : slug === "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID"
            ? (options.source ?? source)
            : slug === "GMAIL_CREATE_EMAIL_DRAFT"
              ? await (
                  options.created ??
                  (async () => ({
                    response_data: {
                      id: "draft-1",
                      message: { id: "feed01", threadId: "thread-9" },
                    },
                  }))
                )()
              : await (options.stored ?? (async () => storedDraft))(),
    };
  });
}

beforeEach(() => {
  vi.resetAllMocks();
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
    ],
  });
  respond();
});
afterEach(() => vi.useRealTimers());

const writes = () =>
  mocks.execute.mock.calls.filter(
    ([slug]) => slug === "GMAIL_CREATE_EMAIL_DRAFT",
  );

describe("createReplyDraft", () => {
  it("derives the recipient from the chosen message, creates the draft once, and proves it by reading it back", async () => {
    const result = await createReplyDraft("user_a", input);
    expect(result).toEqual({
      outcome: "created",
      draft: {
        id: "draft-1",
        messageId: "feed01",
        threadId: "thread-9",
        to: "sender@example.com",
        subject: "Re: Project check-in",
        url: "https://mail.google.com/mail/u/?authuser=mailbox%40example.com#drafts/feed01",
      },
      verification: { status: "verified", notice: null },
      tainted: true,
    });
    expect(mocks.execute.mock.calls.map(([slug]) => slug)).toEqual([
      "GMAIL_GET_PROFILE",
      "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
      "GMAIL_CREATE_EMAIL_DRAFT",
      "GMAIL_GET_DRAFT",
    ]);
    for (const [, body] of mocks.execute.mock.calls) {
      expect(body.userId).toBe("trustclaw_user_a");
      expect(body.connectedAccountId).toBe("ca_mail_a");
    }
    expect(writes()[0]?.[1].arguments).toEqual({
      user_id: "me",
      recipient_email: "sender@example.com",
      subject: "Re: Project check-in",
      body: "Thanks, works for me.",
      is_html: false,
      thread_id: "thread-9",
    });
    expect(mocks.execute).toHaveBeenCalledWith(
      "GMAIL_GET_DRAFT",
      expect.objectContaining({
        arguments: { user_id: "me", draft_id: "draft-1", format: "metadata" },
      }),
    );
  });

  it("refuses to draft to yourself, to sent/draft/spam/trash mail, or to an ambiguous sender, without writing", async () => {
    for (const bad of [
      {
        ...source,
        payload: { headers: [{ name: "From", value: "mailbox@example.com" }] },
      },
      { ...source, labelIds: ["SENT"] },
      { ...source, labelIds: ["TRASH"] },
      {
        ...source,
        payload: {
          headers: [{ name: "From", value: "a@example.com, b@example.com" }],
        },
      },
      { ...source, payload: { headers: [] } },
    ]) {
      respond({ source: bad });
      await expect(createReplyDraft("user_a", input)).rejects.toMatchObject({
        code: "PRECONDITION_FAILED",
      });
    }
    respond({ source: { ...source, id: "other" } });
    await expect(createReplyDraft("user_a", input)).rejects.toMatchObject({
      code: "BAD_GATEWAY",
    });
    expect(writes()).toHaveLength(0);
  });

  it("requires a connected Gmail account before any call", async () => {
    mocks.toolkits.mockResolvedValue({
      items: [{ slug: "gmail", connection: { isActive: false } }],
    });
    await expect(createReplyDraft("user_a", input)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("reports a definite provider refusal without echoing it, and no draft id as unknown", async () => {
    mocks.execute.mockImplementation(async (slug) => ({
      successful: slug !== "GMAIL_CREATE_EMAIL_DRAFT",
      data:
        slug === "GMAIL_GET_PROFILE"
          ? { emailAddress: "mailbox@example.com" }
          : slug === "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID"
            ? source
            : { error: "secret provider detail" },
    }));
    const error = await createReplyDraft("user_a", input).catch(
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ code: "BAD_GATEWAY" });
    expect(String((error as Error).message)).not.toContain(
      "secret provider detail",
    );

    respond({ created: async () => ({ response_data: {} }) });
    await expect(createReplyDraft("user_a", input)).resolves.toMatchObject({
      outcome: "unknown",
    });
    expect(writes()).toHaveLength(2);
    expect(mocks.execute.mock.calls.map(([slug]) => slug)).not.toContain(
      "GMAIL_GET_DRAFT",
    );
  });

  it("treats a timed-out write as an unknown outcome and never retries it", async () => {
    vi.useFakeTimers();
    respond({ created: () => new Promise(() => undefined) });
    const pending = createReplyDraft("user_a", input);
    await vi.advanceTimersByTimeAsync(15_001);
    await expect(pending).resolves.toMatchObject({ outcome: "unknown" });
    expect(writes()).toHaveLength(1);
  });

  it("flags a read-back that differs or fails instead of claiming verification", async () => {
    respond({
      stored: async () => ({
        ...storedDraft,
        message: {
          ...storedDraft.message,
          payload: {
            headers: [{ name: "To", value: "someone-else@example.com" }],
          },
        },
      }),
    });
    await expect(createReplyDraft("user_a", input)).resolves.toMatchObject({
      outcome: "created",
      verification: { status: "mismatch" },
    });
    respond({ stored: () => Promise.reject(new Error("read failed")) });
    const unverified = await createReplyDraft("user_a", input);
    expect(unverified).toMatchObject({
      outcome: "created",
      draft: { id: "draft-1", messageId: "feed01" },
      verification: { status: "unverified" },
    });
    expect(
      mocks.execute.mock.calls.filter(([slug]) => slug === "GMAIL_GET_DRAFT"),
    ).toHaveLength(2);
  });
});
