import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { env } from "~/env";
import { db } from "~/server/clients/db";
import { sendWhatsAppText } from "~/server/clients/whatsapp";
import { parseAgentError } from "~/server/api/routers/trustclaw/agent/error-parser";
import {
  claimWhatsAppContinuation,
  getWhatsAppActive,
} from "~/server/clients/redis";
import {
  ASSISTANT_NOT_ENABLED_MESSAGE,
  canUseAssistantBrief,
} from "~/server/assistant/access";
import { WHATSAPP_KIND } from "~/server/assistant/channels/whatsapp-link";
import { runWhatsAppSegment } from "../whatsapp-segment";
import { whatsAppContinueInput } from "./route.schema";

export const maxDuration = 300;

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

// Next segment of a long WhatsApp run (see whatsapp-segment.ts), called
// server-to-server by the segment before it. Answers once it holds the
// segment's claim; the agent work runs in after().
export async function POST(request: Request) {
  const invocationStartedAt = Date.now();
  if (!env.CRON_SECRET) {
    return new Response("Server misconfigured: CRON_SECRET missing", {
      status: 503,
    });
  }
  const authorization = request.headers.get("authorization") ?? "";
  if (!safeEqual(authorization, `Bearer ${env.CRON_SECRET}`)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const body = whatsAppContinueInput.safeParse(await request.json());
  if (!body.success) {
    return new Response("Invalid request body", { status: 400 });
  }
  const { instanceId, waId, messageId, segment } = body.data;

  // Still linked to the same account - an unlink mid-run ends the chain.
  const identity = await db.channelIdentity.findFirst({
    where: {
      kind: WHATSAPP_KIND,
      externalUserId: waId,
      instanceId,
      status: "active",
    },
    select: {
      id: true,
      instance: {
        select: { user: { select: { email: true, emailVerified: true } } },
      },
    },
  });
  if (!identity) {
    return new Response("Number not linked", { status: 404 });
  }

  const active = await getWhatsAppActive(instanceId);
  if (active !== null && active !== messageId) {
    return Response.json({ continued: false });
  }
  if (!(await claimWhatsAppContinuation(messageId, segment))) {
    return new Response("Segment already started", { status: 409 });
  }
  // Every segment re-checks the Assistant gate, like each inbound message:
  // turning it off or removing someone ends the chain without running.
  if (!canUseAssistantBrief(identity.instance.user)) {
    await sendWhatsAppText(waId, ASSISTANT_NOT_ENABLED_MESSAGE).catch(
      () => undefined,
    );
    return Response.json({ continued: false });
  }

  after(() =>
    runWhatsAppSegment({ ...body.data, invocationStartedAt }).catch(
      async (err: unknown) => {
        console.error(
          "[whatsapp/continue] segment failed",
          err instanceof Error ? err.message : err,
        );
        await sendWhatsAppText(waId, parseAgentError(err)).catch(
          () => undefined,
        );
      },
    ),
  );
  return Response.json({ continued: true }, { status: 202 });
}
