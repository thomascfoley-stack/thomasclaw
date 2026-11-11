import { timingSafeEqual } from "crypto";
import { after, NextResponse } from "next/server";
import { env } from "~/env";
import { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { sendTelegramMessage } from "~/server/clients/telegram";
import { recordActivity } from "~/server/api/routers/trustclaw/activity-memory";
import { parseAgentError } from "~/server/api/routers/trustclaw/agent/error-parser";
import { canUserIdUseAssistant } from "~/server/assistant/access";
import {
  claimTelegramUpdate,
  setTelegramActive,
} from "~/server/clients/redis";
import { telegramUpdateInput } from "./_telegram-webhook.schema";
import { runTelegramSegment } from "./telegram-segment";

// The route ACKs 200 immediately and runs the agent in after(); the budget
// must cover the background run, not the ACK. 60s killed long agent turns.
// Runs that need longer than this Vercel Hobby ceiling are segmented and
// continue in /api/telegram-webhook/continue (see telegram-segment.ts).
export const maxDuration = 300;

export async function POST(request: Request) {
  const invocationStartedAt = Date.now();
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) {
    return new Response("Telegram not configured", { status: 503 });
  }

  const secretToken =
    request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  const expectedSecret = env.TELEGRAM_WEBHOOK_SECRET;
  if (
    secretToken.length !== expectedSecret.length ||
    !timingSafeEqual(Buffer.from(secretToken), Buffer.from(expectedSecret))
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = telegramUpdateInput.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ ok: true });
  }

  const { update_id, message } = parsed.data;
  if (!message?.text) {
    return NextResponse.json({ ok: true });
  }

  if (message.chat.type !== "private") {
    return NextResponse.json({ ok: true });
  }

  // Deduplicate: skip if this update was already claimed (Telegram retry)
  const claimed = await claimTelegramUpdate(update_id);
  if (!claimed) {
    return NextResponse.json({ ok: true });
  }

  const chatId = String(message.chat.id);
  const text = message.text;

  if (text.startsWith("/start")) {
    await handleStartCommand(chatId, text);
    return NextResponse.json({ ok: true });
  }

  // Respond immediately to Telegram, process the message in the background.
  // Agent runs can take 30-120+ seconds - exceeding Telegram's ~60s webhook
  // timeout - which previously caused Telegram to retry and duplicate messages.
  after(
    handleRegularMessage(chatId, text, update_id, invocationStartedAt).catch(
      async (err: unknown) => {
        // The 200 is already sent; log so a failed turn can't surface as an
        // unhandled rejection. Run failures are messaged from inside
        // handleRegularMessage - this last resort covers everything before or
        // around that guarded path, so the user still hears SOMETHING.
        console.error(
          "[telegram] handleRegularMessage failed",
          err instanceof Error ? err.message : err,
        );
        await sendTelegramMessage(chatId, parseAgentError(err)).catch(
          () => undefined,
        );
      },
    ),
  );
  return NextResponse.json({ ok: true });
}

async function handleStartCommand(chatId: string, text: string): Promise<void> {
  const parts = text.split(" ");
  const token = parts[1]?.trim();

  if (!token) {
    await sendTelegramMessage(
      chatId,
      `Welcome! To link your HydraBot agent, use the link from ${env.NEXT_PUBLIC_APP_URL}/dashboard/settings.`,
    );
    return;
  }

  let count = 0;
  try {
    ({ count } = await db.composioClawInstance.updateMany({
      where: {
        telegramLinkToken: token,
        telegramChatId: null,
        telegramLinkTokenExpiresAt: { gt: new Date() },
      },
      data: {
        telegramChatId: chatId,
        telegramLinkToken: null,
        telegramLinkTokenExpiresAt: null,
      },
    }));
  } catch (err) {
    // telegramChatId is @unique: linking a chat that's already bound to a
    // DIFFERENT instance violates the constraint (P2002). Without this catch
    // the webhook 500s, the user gets no reply, and the Telegram retry is
    // swallowed by the update_id dedup.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      await sendTelegramMessage(
        chatId,
        "This Telegram chat is already linked to another HydraBot account. Unlink it there first, then try again.",
      );
      return;
    }
    throw err;
  }

  if (count === 0) {
    await sendTelegramMessage(
      chatId,
      `Invalid or expired link token. Please generate a new one from ${env.NEXT_PUBLIC_APP_URL}/dashboard/settings.`,
    );
    return;
  }

  const linked = await db.composioClawInstance.findUnique({
    where: { telegramChatId: chatId },
    select: { id: true },
  });
  if (linked) {
    recordActivity(linked.id, { kind: "integration", title: "Linked Telegram" });
  }

  await sendTelegramMessage(
    chatId,
    "Linked! I'm your HydraBot agent. Send me a message anytime.",
  );
}

async function handleRegularMessage(
  chatId: string,
  text: string,
  updateId: number,
  invocationStartedAt: number,
): Promise<void> {
  const instance = await db.composioClawInstance.findUnique({
    where: { telegramChatId: chatId },
    select: { id: true, userId: true, assistantTelegram: true },
  });

  if (!instance) {
    await sendTelegramMessage(
      chatId,
      `I don't recognize this chat. Link me from ${env.NEXT_PUBLIC_APP_URL}/dashboard/settings`,
    );
    return;
  }

  // Mark this update as the active generation for this instance.
  // If a previous generation is running, it will detect this change
  // in its onStepFinish and abort.
  await setTelegramActive(instance.id, updateId);

  await runTelegramSegment({
    instanceId: instance.id,
    chatId,
    updateId,
    text,
    segment: 1,
    conversationId: null,
    sentText: false,
    // Routed to the Assistant only while the gate still lets the user in;
    // otherwise the message lands in the ordinary Telegram thread.
    assistantThread:
      instance.assistantTelegram &&
      (await canUserIdUseAssistant(instance.userId)),
    invocationStartedAt,
  });
}
