import { db } from "~/server/clients/db";
import { UNTITLED, titleFrom } from "./chat-title";
import { isAddition, steerText } from "./steer";

// Turns the user didn't want remembered carry Message.memoryOff: nothing
// searches them, and what is remembered of a chat later leaves them out.

// On the message another agent's chat sent (ask_agent, delegate_to_agent):
// which chat it was.
export const FROM_PART = "data-from-chat";
export const fromChat = (conversationId: string) => ({
  type: FROM_PART,
  conversationId,
});

// Marks a request whose memory was turned off after it began: what was said in
// its chat, the chat's name when it comes from that, and what its agent asked
// others meanwhile.
export async function markMemoryOff(
  conversationId: string,
  since: Date,
): Promise<void> {
  await mark(conversationId, since).catch((error: Error) =>
    console.error(`[memory] marking a turn failed: ${error.message}`),
  );
}

async function mark(
  conversationId: string,
  since: Date,
  until?: Date,
): Promise<void> {
  const createdAt = { gte: since, ...(until && { lt: until }) };
  await db.message.updateMany({
    where: { conversationId, messageType: { not: "memory_flush" }, createdAt },
    data: { memoryOff: true },
  });
  const chat = await db.conversation.findUnique({
    where: { id: conversationId },
    select: { instanceId: true, title: true },
  });
  if (!chat) return;
  const asked = await db.message.findMany({
    where: { conversationId, role: "user", createdAt },
    select: { content: true },
  });
  if (asked.some((row) => titleFrom(steerText(row.content)) === chat.title)) {
    await db.conversation.updateMany({
      where: { id: conversationId, title: chat.title },
      data: { title: UNTITLED },
    });
  }
  const elsewhere = await db.message.findMany({
    where: {
      instanceId: chat.instanceId,
      role: "user",
      createdAt,
      content: { array_contains: [fromChat(conversationId)] },
    },
    select: { conversationId: true, createdAt: true },
  });
  for (const row of elsewhere) {
    if (!row.conversationId) continue;
    const next = await db.message.findMany({
      where: {
        conversationId: row.conversationId,
        role: "user",
        messageType: "regular",
        createdAt: { gt: row.createdAt },
      },
      orderBy: { createdAt: "asc" },
      select: { content: true, createdAt: true },
      take: 20,
    });
    await mark(
      row.conversationId,
      row.createdAt,
      next.find(({ content }) => !isAddition(content))?.createdAt,
    );
  }
}

// Whether the reply a later segment goes on with has memory turned off. That
// segment can't tell when the request was a scheduled task, asked again here.
export async function lastReplyMemoryOff(
  conversationId: string,
): Promise<boolean> {
  const reply = await db.message.findFirst({
    where: {
      conversationId,
      role: "assistant",
      messageType: "regular",
      source: { not: "cron" },
    },
    orderBy: { createdAt: "desc" },
    select: { memoryOff: true },
  });
  return reply?.memoryOff === true;
}

// Whether a chat has such turns from before `before`: a summary of that part
// may hold what was said in them.
export async function hasMemoryOffTurns(
  conversationId: string,
  before: Date,
): Promise<boolean> {
  const row = await db.message.findFirst({
    where: {
      conversationId,
      messageType: "regular",
      memoryOff: true,
      createdAt: { lt: before },
    },
    select: { id: true },
  });
  return row !== null;
}
