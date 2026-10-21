import "server-only";
import { db } from "~/server/clients/db";

export const ASSISTANT_CONVERSATION_KIND = "assistant";
export const ASSISTANT_CONVERSATION_TITLE = "Assistant";

// One Assistant thread per instance, shared by the web app and Telegram.
// Found by kind, never by title, so a renamed chat can't impersonate it.
export async function findOrCreateAssistantConversationId(
  instanceId: string,
): Promise<string> {
  const existing = await db.conversation.findFirst({
    where: { instanceId, kind: ASSISTANT_CONVERSATION_KIND },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  if (existing) return existing.id;
  const created = await db.conversation.create({
    data: {
      instanceId,
      title: ASSISTANT_CONVERSATION_TITLE,
      kind: ASSISTANT_CONVERSATION_KIND,
    },
    select: { id: true },
  });
  return created.id;
}
