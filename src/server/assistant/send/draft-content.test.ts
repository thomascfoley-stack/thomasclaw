import { describe, expect, it } from "vitest";
import {
  gmailDraftsUrl,
  gmailSentUrl,
  MAX_PREVIEW_BODY_CHARS,
  previewHashOf,
  readDraftContent,
} from "./draft-content";
import { gmailDraftFull, type GmailDraftFull } from "./send.schema";

const b64 = (text: string, encoding: BufferEncoding = "utf8") =>
  Buffer.from(text, encoding).toString("base64url");

const headers = [
  { name: "From", value: "Me <me@example.com>" },
  { name: "To", value: "Sender <sender@example.com>" },
  { name: "Cc", value: "copy@example.com" },
  { name: "Bcc", value: "hidden@example.com" },
  { name: "Subject", value: "Re: Project check-in" },
];

function draft(
  payload: Partial<GmailDraftFull["message"]["payload"]>,
  extra: Partial<GmailDraftFull["message"]> = {},
): GmailDraftFull {
  return gmailDraftFull.parse({
    id: "r-123",
    message: {
      id: "feed01",
      threadId: "thread-9",
      labelIds: ["DRAFT"],
      ...extra,
      payload: { headers, ...payload },
    },
  });
}

describe("readDraftContent", () => {
  it("reads recipients, subject and a plain-text body exactly as Gmail holds them", () => {
    const content = readDraftContent(
      draft({
        mimeType: "text/plain",
        body: { data: b64("Thanks,\r\nworks for me.\r\n") },
      }),
      "me@example.com",
    );
    expect(content.preview).toEqual({
      draftId: "r-123",
      from: "Me <me@example.com>",
      to: "Sender <sender@example.com>",
      cc: "copy@example.com",
      bcc: "hidden@example.com",
      subject: "Re: Project check-in",
      body: "Thanks,\nworks for me.",
      formattedCopy: false,
      blocked: null,
      tainted: true,
    });
    expect(content.messageId).toBe("feed01");
    expect(content.threadId).toBe("thread-9");
  });

  it("shows the plain alternative of a draft edited in Gmail and says a formatted copy goes too", () => {
    const content = readDraftContent(
      draft({
        mimeType: "multipart/alternative",
        parts: [
          { mimeType: "text/plain", body: { data: b64("Hello there") } },
          { mimeType: "text/html", body: { data: b64("<b>Hello</b> there") } },
        ],
      }),
      null,
    );
    expect(content.preview.body).toBe("Hello there");
    expect(content.preview.formattedCopy).toBe(true);
    expect(content.preview.blocked).toBeNull();
  });

  it("decodes the part's declared charset", () => {
    const content = readDraftContent(
      draft({
        mimeType: "multipart/mixed",
        parts: [
          {
            mimeType: "text/plain",
            headers: [
              {
                name: "Content-Type",
                value: 'text/plain; charset="ISO-8859-1"',
              },
            ],
            body: { data: b64("Café", "latin1") },
          },
        ],
      }),
      null,
    );
    expect(content.preview.body).toBe("Café");
  });

  it("blocks what the preview can't show: attachments, HTML-only bodies, no recipients, overlong bodies", () => {
    const attachments = readDraftContent(
      draft({
        mimeType: "multipart/mixed",
        parts: [
          { mimeType: "text/plain", body: { data: b64("See attached") } },
          {
            mimeType: "application/pdf",
            filename: "quote.pdf",
            body: { attachmentId: "att-1", size: 2000 },
          },
        ],
      }),
      null,
    );
    expect(attachments.preview.blocked?.reason).toBe("attachments");

    const listed = readDraftContent(
      draft({}, { messageText: "Hi", attachmentList: [{ filename: "a.png" }] }),
      null,
    );
    expect(listed.preview.blocked?.reason).toBe("attachments");

    const htmlOnly = readDraftContent(
      draft({ mimeType: "text/html", body: { data: b64("<p>Hi</p>") } }),
      null,
    );
    expect(htmlOnly.preview.blocked?.reason).toBe("html_only");
    expect(htmlOnly.preview.body).toBe("");

    const nobody = readDraftContent(
      gmailDraftFull.parse({
        id: "r-123",
        message: {
          payload: {
            mimeType: "text/plain",
            headers: [{ name: "Subject", value: "Hi" }],
            body: { data: b64("Hi") },
          },
        },
      }),
      null,
    );
    expect(nobody.preview.blocked?.reason).toBe("no_recipients");

    const long = readDraftContent(
      draft({
        mimeType: "text/plain",
        body: { data: b64("x".repeat(MAX_PREVIEW_BODY_CHARS + 1)) },
      }),
      null,
    );
    expect(long.preview.blocked?.reason).toBe("too_long");
    expect(long.preview.body).toHaveLength(MAX_PREVIEW_BODY_CHARS);
  });

  it("falls back to Composio's processed text and the mailbox address", () => {
    const content = readDraftContent(
      draft(
        { headers: headers.filter((h) => h.name !== "From") },
        { messageText: "Processed body" },
      ),
      "me@example.com",
    );
    expect(content.preview.body).toBe("Processed body");
    expect(content.preview.from).toBe("me@example.com");
  });
});

describe("previewHashOf", () => {
  const base = {
    to: "a@example.com",
    cc: "",
    bcc: "",
    subject: "Hi",
    body: "Hello",
  };

  it("is stable and changes when any shown field changes", () => {
    const hash = previewHashOf(base);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(previewHashOf({ ...base })).toBe(hash);
    for (const field of ["to", "cc", "bcc", "subject", "body"] as const) {
      expect(previewHashOf({ ...base, [field]: `${base[field]}x` })).not.toBe(
        hash,
      );
    }
    // Field boundaries are part of the hash.
    expect(previewHashOf({ ...base, subject: "Hi", body: "Hello" })).not.toBe(
      previewHashOf({ ...base, subject: "HiH", body: "ello" }),
    );
  });
});

describe("Gmail links", () => {
  it("points at the user's own mailbox and only appends a hex message id", () => {
    expect(gmailSentUrl("me@example.com", "feed01")).toBe(
      "https://mail.google.com/mail/u/?authuser=me%40example.com#sent/feed01",
    );
    expect(gmailSentUrl(null, "not a hex id")).toBe(
      "https://mail.google.com/mail/u/0/#sent",
    );
    expect(gmailDraftsUrl("me@example.com", null)).toBe(
      "https://mail.google.com/mail/u/?authuser=me%40example.com#drafts",
    );
  });
});
