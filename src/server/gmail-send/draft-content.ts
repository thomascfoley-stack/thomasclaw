import { createHash } from "node:crypto";
import { gmailId } from "~/server/clients/composio-provider.schema";
import type { DraftPreview, GmailDraftFull } from "./send.schema";

// What a Gmail draft will send, read from its `full` MIME tree. The preview
// shows the plain-text body; anything this view can't show exactly
// (attachments, an HTML-only body, a body too long to show whole) blocks the
// send here instead of sending something the user did not see.

export const MAX_PREVIEW_BODY_CHARS = 200_000;
const MAX_DEPTH = 8;

type Part = NonNullable<GmailDraftFull["message"]["payload"]["parts"]>[number];

type Collected = {
  texts: string[];
  html: boolean;
  htmlOnly: boolean;
  attachments: number;
};

type DraftHeaders = { name: string; value: string }[] | undefined;

function headerValue(headers: DraftHeaders, name: string): string {
  return (headers ?? [])
    .filter((header) => header.name.trim().toLowerCase() === name)
    .map((header) => header.value.trim())
    .filter(Boolean)
    .join(", ");
}

function charsetOf(part: Part): string {
  const match = /charset\s*=\s*"?([^";\s]+)"?/i.exec(
    headerValue(part.headers, "content-type"),
  );
  return match?.[1]?.toLowerCase() ?? "utf-8";
}

function decode(data: string | undefined, charset: string): string {
  if (!data) return "";
  const bytes = Buffer.from(data, "base64url");
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function isAttachment(part: Part): boolean {
  return Boolean(part.filename?.trim()) || Boolean(part.body?.attachmentId);
}

function empty(): Collected {
  return { texts: [], html: false, htmlOnly: false, attachments: 0 };
}

function walk(part: Part, depth: number, out: Collected): void {
  if (depth > MAX_DEPTH) {
    out.attachments += 1;
    return;
  }
  if (isAttachment(part)) {
    out.attachments += 1;
    return;
  }
  const mime = (part.mimeType ?? "").toLowerCase();
  if (mime.startsWith("multipart/alternative")) {
    // Recipients see one alternative; the preview shows the plain one.
    const children = (part.parts ?? []).map((child) => {
      const collected = empty();
      walk(child, depth + 1, collected);
      return collected;
    });
    const plain = children.find((child) => child.texts.length > 0);
    for (const child of children) out.attachments += child.attachments;
    if (plain) {
      out.texts.push(...plain.texts);
      if (children.some((child) => child.html || child.htmlOnly)) {
        out.html = true;
      }
    } else if (children.some((child) => child.html || child.htmlOnly)) {
      out.htmlOnly = true;
    }
    return;
  }
  if (mime.startsWith("multipart/")) {
    for (const child of part.parts ?? []) walk(child, depth + 1, out);
    return;
  }
  if (mime.startsWith("text/plain") || (!mime && part.body?.data)) {
    out.texts.push(decode(part.body?.data, charsetOf(part)));
    return;
  }
  if (mime.startsWith("text/html")) {
    out.htmlOnly = true;
    return;
  }
  if (mime || part.body?.data) out.attachments += 1;
}

function normalizeBody(text: string): string {
  return text.replace(/\r\n?/g, "\n").trimEnd();
}

export type DraftContent = {
  preview: Omit<DraftPreview, "draftUrl">;
  messageId: string | null;
  threadId: string | null;
};

const blockedNotices: Record<
  NonNullable<DraftPreview["blocked"]>["reason"],
  string
> = {
  no_recipients:
    "This draft has no recipients. Add them in Gmail, then review it here again.",
  attachments:
    "This draft has attachments, which this preview can't show. Open it in Gmail to send it.",
  html_only:
    "This draft only has a formatted (HTML) version, which this preview can't show exactly. Open it in Gmail to send it.",
  too_long:
    "This draft is too long to show in full here. Open it in Gmail to send it.",
};

export function readDraftContent(
  draft: GmailDraftFull,
  own: string | null,
): DraftContent {
  const message = draft.message;
  const payload = message.payload;
  const collected = empty();
  walk(payload, 0, collected);
  if (
    collected.texts.length === 0 &&
    !collected.htmlOnly &&
    message.messageText
  ) {
    collected.texts.push(message.messageText);
  }
  collected.attachments += message.attachmentList?.length ?? 0;

  const headers = payload.headers;
  const to = headerValue(headers, "to");
  const cc = headerValue(headers, "cc");
  const bcc = headerValue(headers, "bcc");
  const subject = headerValue(headers, "subject");
  const fullBody = normalizeBody(collected.texts.join("\n"));
  const body = fullBody.slice(0, MAX_PREVIEW_BODY_CHARS);

  const reason: NonNullable<DraftPreview["blocked"]>["reason"] | null =
    !to && !cc && !bcc
      ? "no_recipients"
      : collected.attachments > 0
        ? "attachments"
        : collected.htmlOnly
          ? "html_only"
          : fullBody.length > MAX_PREVIEW_BODY_CHARS
            ? "too_long"
            : null;

  return {
    preview: {
      draftId: draft.id,
      from: headerValue(headers, "from") || own,
      to,
      cc,
      bcc,
      subject,
      body,
      formattedCopy: collected.html,
      blocked: reason ? { reason, notice: blockedNotices[reason] } : null,
      tainted: true,
    },
    messageId: message.id ?? null,
    threadId: message.threadId ?? null,
  };
}

// The approval contract: a hash of exactly the fields the preview shows as
// what goes out. The user edited the draft in Gmail if this changes.
export function previewHashOf(
  preview: Pick<DraftPreview, "to" | "cc" | "bcc" | "subject" | "body">,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "assistant-send-v1",
        preview.to,
        preview.cc,
        preview.bcc,
        preview.subject,
        preview.body,
      ]),
    )
    .digest("hex");
}

function gmailUrl(
  own: string | null,
  folder: "drafts" | "sent",
  messageId: string | null,
): string {
  const base = own
    ? `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(own)}#${folder}`
    : `https://mail.google.com/mail/u/0/#${folder}`;
  return messageId && gmailId.safeParse(messageId).success
    ? `${base}/${messageId}`
    : base;
}

export function gmailDraftsUrl(
  own: string | null,
  messageId: string | null,
): string {
  return gmailUrl(own, "drafts", messageId);
}

export function gmailSentUrl(
  own: string | null,
  messageId: string | null,
): string {
  return gmailUrl(own, "sent", messageId);
}
