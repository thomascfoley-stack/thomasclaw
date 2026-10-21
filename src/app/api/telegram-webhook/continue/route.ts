import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { env } from "~/env";
import { db } from "~/server/clients/db";
import { sendTelegramMessage } from "~/server/clients/telegram";
import { parseAgentError } from "~/server/api/routers/trustclaw/agent/error-parser";
import {
  claimTelegramContinuation,
  getTelegramActive,
} from "~/server/clients/redis";
import { runTelegramSegment } from "../telegram-segment";
import { telegramContinueInput } from "./route.schema";

// Same ceiling as the webhook: each segment ends well inside it.
export const maxDuration = 300;

// Constant-time compare so the bearer check can't leak CRON_SECRET via timing.
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

// Next segment of a long Telegram run (see telegram-segment.ts), called
// server-to-server by the segment before it. Answers as soon as it holds the
// segment's claim; the agent work runs in after(), so the caller can wind
// down.
export async function POST(request: Request) {
  const invocationStartedAt = Date.now();
  // Always bearer-gated, dev included: only our own segments call this.
  if (!env.CRON_SECRET) {
    return new Response("Server misconfigured: CRON_SECRET missing", {
      status: 503,
    });
  }
  const authorization = request.headers.get("authorization") ?? "";
  if (!safeEqual(authorization, `Bearer ${env.CRON_SECRET}`)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const body = telegramContinueInput.safeParse(await request.json());
  if (!body.success) {
    return new Response("Invalid request body", { status: 400 });
  }
  const { instanceId, chatId, updateId, segment } = body.data;

  // Still linked to the same chat - an unlink mid-run ends the chain.
  const instance = await db.composioClawInstance.findFirst({
    where: { id: instanceId, telegramChatId: chatId },
    select: { id: true, assistantTelegram: true },
  });
  if (!instance) {
    return new Response("Chat not linked", { status: 404 });
  }

  // A newer message superseded the run between segments.
  const activeUpdateId = await getTelegramActive(instanceId);
  if (activeUpdateId !== null && activeUpdateId !== updateId) {
    return Response.json({ continued: false });
  }
  if (!(await claimTelegramContinuation(updateId, segment))) {
    return new Response("Segment already started", { status: 409 });
  }

  after(() =>
    runTelegramSegment({
      ...body.data,
      // Only a fallback: the segment is pinned to the run's conversation.
      assistantThread: instance.assistantTelegram,
      invocationStartedAt,
    }).catch(
      async (err: unknown) => {
        // Run failures are messaged from inside runTelegramSegment - this
        // last resort covers anything around that guarded path.
        console.error(
          "[telegram/continue] segment failed",
          err instanceof Error ? err.message : err,
        );
        await sendTelegramMessage(chatId, parseAgentError(err)).catch(
          () => undefined,
        );
      },
    ),
  );
  return Response.json({ continued: true }, { status: 202 });
}
