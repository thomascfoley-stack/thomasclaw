import type { GmailFullMessage } from "./prep.schema";

export const PREP_EXCERPT_CHARS = 1500;

type Part = NonNullable<
  NonNullable<GmailFullMessage["payload"]>["parts"]
>[number];

function decode(data: string | undefined): string {
  if (!data) return "";
  try {
    return Buffer.from(data, "base64url").toString("utf8");
  } catch {
    return "";
  }
}

function plainParts(parts: Part[] | undefined, depth: number, out: string[]) {
  if (!parts || depth > 5) return;
  for (const part of parts) {
    if (part.mimeType?.toLowerCase().startsWith("text/plain")) {
      out.push(decode(part.body?.data));
    }
    plainParts(part.parts, depth + 1, out);
    if (out.length >= 10) return;
  }
}

// Collapse to one bounded excerpt of printable text. Lone surrogates and
// control characters are replaced so the excerpt serializes cleanly.
export function clean(text: string, max: number): string {
  return text
    .replace(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
      "�",
    )
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

// The readable body of a message in Gmail's `full` format, or Composio's
// processed text when present, else the snippet. Never HTML.
export function messageExcerpt(message: GmailFullMessage): string {
  if (message.messageText) {
    return clean(message.messageText, PREP_EXCERPT_CHARS);
  }
  const payload = message.payload;
  const texts: string[] = [];
  if (payload?.mimeType?.toLowerCase().startsWith("text/plain")) {
    texts.push(decode(payload.body?.data));
  }
  plainParts(payload?.parts, 0, texts);
  const body = texts.join("\n");
  return clean(body || (message.snippet ?? ""), PREP_EXCERPT_CHARS);
}
