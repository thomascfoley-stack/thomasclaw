import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "~/env";

const DEFAULT_GRAPH_VERSION = "v25.0";

// Free-form text bodies cap at 4096 characters. Longer replies go out as at
// most MAX_PARTS messages, the last one pointing to the app for the rest.
const WHATSAPP_MAX_MESSAGE_CHARS = 4096;
const MAX_PARTS = 3;

export function isWhatsAppConfigured(): boolean {
  return (
    env.WHATSAPP_ENABLED === "true" &&
    !!env.WHATSAPP_ACCESS_TOKEN &&
    !!env.WHATSAPP_PHONE_NUMBER_ID &&
    !!env.WHATSAPP_APP_SECRET &&
    !!env.WHATSAPP_VERIFY_TOKEN
  );
}

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

// Owner-only by construction: an empty list answers nobody.
export function isAllowedWhatsAppSender(
  waId: string,
  allowedNumbers: string | undefined = env.WHATSAPP_ALLOWED_NUMBERS,
): boolean {
  const sender = digitsOnly(waId);
  if (!sender) return false;
  return (allowedNumbers ?? "")
    .split(",")
    .map(digitsOnly)
    .filter(Boolean)
    .includes(sender);
}

// "+44 •••• 123": enough to recognise your own number, not to read it back.
export function maskWhatsAppNumber(waId: string): string {
  const digits = digitsOnly(waId);
  if (digits.length <= 5) return `+${digits}`;
  return `+${digits.slice(0, 2)} •••• ${digits.slice(-3)}`;
}

// Meta signs every webhook POST with the app secret over the exact raw body:
// X-Hub-Signature-256: sha256=<hex>.
export function verifyWhatsAppSignature(
  rawBody: string,
  header: string | null,
  appSecret: string | undefined = env.WHATSAPP_APP_SECRET,
): boolean {
  if (!appSecret || !header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret)
    .update(rawBody, "utf8")
    .digest("hex");
  const supplied = header.slice("sha256=".length);
  if (supplied.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
}

export function verifyWhatsAppHandshake(
  token: string | null,
  verifyToken: string | undefined = env.WHATSAPP_VERIFY_TOKEN,
): boolean {
  if (!verifyToken || !token) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(verifyToken);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Agent Markdown to WhatsApp's own markup. Links keep their URL visible as
// text (no previews are requested), so the user sees where one goes.
export function toWhatsAppText(markdown: string): string {
  return markdown
    .replace(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/g, "```$1```")
    .replace(/^#{1,6}\s+(.+)$/gm, "*$1*")
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/__(.+?)__/g, "*$1*")
    .replace(/~~(.+?)~~/g, "~$1~")
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, "$1 ($2)")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, "$1 ($2)");
}

// Split into WhatsApp-sized parts on newline, then word boundaries. Beyond
// MAX_PARTS the rest is cut and the last part says where to read it.
export function chunkWhatsAppText(text: string, readMoreUrl: string): string[] {
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > WHATSAPP_MAX_MESSAGE_CHARS) {
    const window = remaining.slice(0, WHATSAPP_MAX_MESSAGE_CHARS);
    let splitAt = window.lastIndexOf("\n");
    if (splitAt <= 0) splitAt = window.lastIndexOf(" ");
    if (splitAt <= 0) splitAt = WHATSAPP_MAX_MESSAGE_CHARS;
    chunks.push(remaining.slice(0, splitAt));
    const skip = splitAt < WHATSAPP_MAX_MESSAGE_CHARS ? 1 : 0;
    remaining = remaining.slice(splitAt + skip);
  }
  if (remaining) chunks.push(remaining);
  if (chunks.length <= MAX_PARTS) return chunks;

  const notice = `\n\n… The rest is in the app: ${readMoreUrl}`;
  const kept = chunks.slice(0, MAX_PARTS);
  const last = kept[MAX_PARTS - 1] ?? "";
  kept[MAX_PARTS - 1] =
    last.slice(0, WHATSAPP_MAX_MESSAGE_CHARS - notice.length) + notice;
  return kept;
}

function messagesUrl(): string {
  if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) {
    throw new Error("WhatsApp not configured");
  }
  const version = env.WHATSAPP_GRAPH_VERSION ?? DEFAULT_GRAPH_VERSION;
  return `https://graph.facebook.com/${version}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
}

async function postMessages(
  payload: Record<string, unknown>,
): Promise<boolean> {
  const response = await fetch(messagesUrl(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
    },
    body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
    signal: AbortSignal.timeout(15_000),
  });
  return response.ok;
}

// Best-effort, like the Telegram helpers: a failed send is logged (status
// only, never the body or the number) and never throws into the agent loop.
export async function sendWhatsAppText(
  to: string,
  body: string,
): Promise<void> {
  try {
    const ok = await postMessages({
      recipient_type: "individual",
      to,
      type: "text",
      text: { preview_url: false, body },
    });
    if (!ok) {
      console.error("[whatsapp] send failed", { textLength: body.length });
    }
  } catch (err) {
    console.error(
      "[whatsapp] send error",
      err instanceof Error ? err.message : err,
    );
  }
}

export async function sendWhatsAppReply(
  to: string,
  markdown: string,
  readMoreUrl: string,
): Promise<void> {
  for (const part of chunkWhatsAppText(toWhatsAppText(markdown), readMoreUrl)) {
    await sendWhatsAppText(to, part);
  }
}

// Marks the user's message read and shows "typing…" until we reply or 25 s
// pass. Only called when a reply is on its way.
export async function showWhatsAppTyping(messageId: string): Promise<void> {
  try {
    await postMessages({
      status: "read",
      message_id: messageId,
      typing_indicator: { type: "text" },
    });
  } catch {
    // Cosmetic; the reply still goes out.
  }
}
