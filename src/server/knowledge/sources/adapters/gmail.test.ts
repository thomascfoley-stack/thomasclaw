import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { SourceReadError, type SourceReader } from "../composio-reader";
import {
  buildGmailQuery,
  gmailAdapter,
  gmailCheckpoint,
  normalizeGmailMessage,
} from "./gmail";

type Responder = () => object;
type Responses = Record<string, object | Responder>;

function fakeReader(responses: Responses) {
  const calls: {
    slug: string;
    args: Record<string, string | number | boolean | string[]>;
  }[] = [];
  const reader: SourceReader = {
    accountId: "ca_mail",
    async execute<T>(
      slug: string,
      args: Record<string, string | number | boolean | string[]>,
      schema: z.ZodType<T, z.ZodTypeDef, object>,
    ): Promise<T> {
      calls.push({ slug, args });
      const response = responses[slug];
      if (!response)
        throw new SourceReadError(`no response for ${slug}`, "rejected");
      const value: object =
        typeof response === "function" ? (response as Responder)() : response;
      return schema.parse(value);
    },
  };
  return { reader, calls };
}

const now = new Date("2026-10-21T20:00:00Z");
const base = {
  backfillDays: 7,
  exclusions: { labels: [], senders: [], channels: [] },
  now,
  timezone: "America/Los_Angeles",
};

describe("buildGmailQuery", () => {
  it("always excludes spam, trash and drafts and applies exclusions", () => {
    const query = buildGmailQuery(1_700_000_000, {
      labels: ["CATEGORY_PROMOTIONS", "My Label"],
      senders: ["news@example.com", "example.org"],
      channels: [],
    });
    expect(query).toBe(
      'after:1700000000 -in:spam -in:trash -in:drafts -label:CATEGORY_PROMOTIONS -label:"My Label" -from:news@example.com -from:example.org',
    );
  });

  it("drops exclusion entries that cannot be quoted", () => {
    expect(
      buildGmailQuery(10, {
        labels: ["x".repeat(101)],
        senders: [],
        channels: [],
      }),
    ).toBe("after:10 -in:spam -in:trash -in:drafts");
  });

  it("leaves out the date bound for all time", () => {
    expect(buildGmailQuery(0, { labels: [], senders: [], channels: [] })).toBe(
      "-in:spam -in:trash -in:drafts",
    );
  });
});

describe("normalizeGmailMessage", () => {
  it("builds a headed body, a stable url and a version from time and labels", () => {
    const item = normalizeGmailMessage({
      messageId: "abc123",
      threadId: "t1",
      subject: "Invoice",
      sender: "Ann <ann@example.com>",
      to: "me@example.com",
      messageText: "Please pay by Friday.",
      messageTimestamp: "2026-10-20T10:00:00Z",
      labelIds: ["INBOX", "IMPORTANT"],
    });
    expect(item).not.toBeNull();
    expect(item!.externalId).toBe("abc123");
    expect(item!.url).toBe("https://mail.google.com/mail/u/0/#all/abc123");
    expect(item!.version).toBe("2026-10-20T10:00:00.000Z|IMPORTANT,INBOX");
    expect(item!.text).toContain("From: Ann <ann@example.com>");
    expect(item!.text).toContain("Subject: Invoice");
    expect(item!.text.endsWith("Please pay by Friday.")).toBe(true);
    expect(item!.occurredAt?.toISOString()).toBe("2026-10-20T10:00:00.000Z");
    expect(item!.metadata).toEqual({
      from: "Ann <ann@example.com>",
      labels: "IMPORTANT,INBOX",
      thread: "t1",
      people: "ann@example.com,me@example.com",
    });
  });

  it("falls back to the preview and internalDate and tolerates a missing subject", () => {
    const item = normalizeGmailMessage({
      id: "def456",
      preview: { body: "short body" },
      internalDate: "1760954400000",
    });
    expect(item!.title).toBe("(no subject)");
    expect(item!.text).toContain("short body");
    expect(item!.occurredAt?.getTime()).toBe(1760954400000);
  });

  it("returns null without a message id", () => {
    expect(normalizeGmailMessage({ subject: "x" })).toBeNull();
  });
});

describe("gmailAdapter.fetchPage", () => {
  it("starts a pass from the backfill window and keeps the page token", async () => {
    const { reader, calls } = fakeReader({
      GMAIL_FETCH_EMAILS: {
        messages: [
          {
            messageId: "a1",
            subject: "One",
            messageText: "x",
            messageTimestamp: "2026-10-20T10:00:00Z",
          },
        ],
        nextPageToken: "page2",
      },
    });
    const page = await gmailAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: null,
    });
    expect(page.items.map((item) => item.externalId)).toEqual(["a1"]);
    expect(page.hasMore).toBe(true);
    expect(page.passCompleted).toBe(false);
    const checkpoint = gmailCheckpoint.parse(page.checkpoint);
    const expectedSince = Math.floor(now.getTime() / 1000) - 7 * 24 * 60 * 60;
    expect(checkpoint.pass).toEqual({
      since: expectedSince,
      startedAt: now.getTime(),
      pageToken: "page2",
    });
    expect(calls[0]!.slug).toBe("GMAIL_FETCH_EMAILS");
    expect(calls[0]!.args.query).toBe(
      `after:${expectedSince} -in:spam -in:trash -in:drafts`,
    );
    expect(calls[0]!.args.page_token).toBeUndefined();
    expect(calls[0]!.args.include_spam_trash).toBe(false);
  });

  it("completes the pass, takes the profile history id and overlaps the next pass", async () => {
    const { reader, calls } = fakeReader({
      GMAIL_FETCH_EMAILS: { messages: [] },
      GMAIL_GET_PROFILE: { emailAddress: "me@example.com", historyId: 4242 },
    });
    const page = await gmailAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: {
        v: 1,
        since: null,
        pass: {
          since: 100,
          startedAt: now.getTime() - 60_000,
          pageToken: "page2",
        },
        historyId: null,
      },
    });
    expect(calls[0]!.args.page_token).toBe("page2");
    expect(page.hasMore).toBe(false);
    expect(page.passCompleted).toBe(true);
    expect(gmailCheckpoint.parse(page.checkpoint)).toEqual({
      v: 1,
      since: Math.floor((now.getTime() - 60_000) / 1000) - 3600,
      pass: null,
      historyId: "4242",
    });
  });

  it("reads deletions from the history feed before a new pass", async () => {
    const { reader, calls } = fakeReader({
      GMAIL_LIST_HISTORY: {
        history: [
          { id: 5001, messagesDeleted: [{ message: { id: "a0b1" } }] },
          {
            id: 5002,
            labelsAdded: [
              { message: { id: "c2d3" }, labelIds: ["TRASH"] },
              { message: { id: "e4f5" }, labelIds: ["STARRED"] },
            ],
          },
        ],
        historyId: 5100,
      },
      GMAIL_FETCH_EMAILS: { messages: [] },
    });
    const page = await gmailAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: { v: 1, since: 500, pass: null, historyId: "4242" },
    });
    expect(calls[0]!.slug).toBe("GMAIL_LIST_HISTORY");
    expect(calls[0]!.args.start_history_id).toBe("4242");
    expect(page.deletedExternalIds.sort()).toEqual(["a0b1", "c2d3"]);
    expect(gmailCheckpoint.parse(page.checkpoint).historyId).toBe("5100");
    expect(calls[1]!.args.query).toContain("after:500");
  });

  it("reports a reset history id instead of hiding it", async () => {
    const { reader } = fakeReader({
      GMAIL_LIST_HISTORY: () => {
        throw new SourceReadError("historyIdTooOld", "rejected");
      },
      GMAIL_FETCH_EMAILS: { messages: [] },
      GMAIL_GET_PROFILE: { emailAddress: "me@example.com", historyId: "9" },
    });
    const page = await gmailAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: { v: 1, since: 500, pass: null, historyId: "1" },
    });
    expect(page.notices.join(" ")).toMatch(/deletion history was reset/);
    expect(gmailCheckpoint.parse(page.checkpoint).historyId).toBe("9");
  });

  it("counts unparseable messages instead of failing the page", async () => {
    const { reader } = fakeReader({
      GMAIL_FETCH_EMAILS: {
        messages: [
          { messageId: "0a1b", subject: "x" },
          { messageId: "not hex!" },
        ],
      },
      GMAIL_GET_PROFILE: { emailAddress: "me@example.com" },
    });
    const page = await gmailAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: null,
    });
    expect(page.items).toHaveLength(1);
    expect(page.notices.join(" ")).toMatch(/1 message\(s\)/);
  });
});
