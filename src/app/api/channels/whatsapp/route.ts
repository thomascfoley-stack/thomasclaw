import { after, NextResponse } from "next/server";
import { env } from "~/env";
import {
  isAllowedWhatsAppSender,
  isWhatsAppConfigured,
  sendWhatsAppText,
  verifyWhatsAppHandshake,
  verifyWhatsAppSignature,
} from "~/server/clients/whatsapp";
import { parseAgentError } from "~/server/api/routers/trustclaw/agent/error-parser";
import { handleWhatsAppMessage, recordInboundEvent } from "./inbound";
import { messagesForNumber, whatsAppWebhookInput } from "./route.schema";

// The route ACKs 200 at once and runs the agent in after(). Runs longer than
// the Vercel Hobby ceiling are segmented (whatsapp-segment.ts).
export const maxDuration = 300;

// Meta's subscription handshake: echo hub.challenge for our verify token.
export async function GET(request: Request) {
  if (!isWhatsAppConfigured()) {
    return new Response("WhatsApp not configured", { status: 503 });
  }
  const params = new URL(request.url).searchParams;
  if (
    params.get("hub.mode") !== "subscribe" ||
    !verifyWhatsAppHandshake(params.get("hub.verify_token"))
  ) {
    return new Response("Forbidden", { status: 403 });
  }
  return new Response(params.get("hub.challenge") ?? "", {
    status: 200,
    headers: { "Content-Type": "text/plain" },
  });
}

export async function POST(request: Request) {
  const invocationStartedAt = Date.now();
  if (!isWhatsAppConfigured()) {
    return new Response("WhatsApp not configured", { status: 503 });
  }

  // The signature covers the exact bytes Meta sent, so read the raw body.
  const rawBody = await request.text();
  if (
    !verifyWhatsAppSignature(
      rawBody,
      request.headers.get("x-hub-signature-256"),
    )
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ ok: true });
  }
  const parsed = whatsAppWebhookInput.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ ok: true });
  }

  // Numbers outside the owner's list are dropped before anything is stored.
  const messages = messagesForNumber(
    parsed.data,
    env.WHATSAPP_PHONE_NUMBER_ID ?? "",
  ).filter((message) => isAllowedWhatsAppSender(message.from));

  const accepted: Array<{
    message: (typeof messages)[number];
    eventId: string;
  }> = [];
  for (const message of messages) {
    const eventId = await recordInboundEvent(message);
    if (eventId) accepted.push({ message, eventId });
  }

  // Side by side, like separate webhook calls: a long run for one message
  // must not hold the next past the function's budget. The newest message
  // supersedes an older run at its next step.
  if (accepted.length > 0) {
    after(() =>
      Promise.all(
        accepted.map(({ message, eventId }) =>
          handleWhatsAppMessage(message, eventId, invocationStartedAt).catch(
            async (err: unknown) => {
              console.error(
                "[whatsapp] handleWhatsAppMessage failed",
                err instanceof Error ? err.message : err,
              );
              await sendWhatsAppText(message.from, parseAgentError(err)).catch(
                () => undefined,
              );
            },
          ),
        ),
      ),
    );
  }
  return NextResponse.json({ ok: true });
}
