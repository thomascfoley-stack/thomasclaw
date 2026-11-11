import { db } from "~/server/clients/db";

// Puts an item in the user's "Needs you" inbox under an agent. Raising a
// title that is already open is a no-op, so hourly checks and repeated
// failures can't pile up duplicates.
export async function raiseAgentFlag(p: {
  instanceId: string;
  conversationId: string;
  title: string;
  detail?: string | null;
}): Promise<{ id: string; title: string; alreadyOpen: boolean }> {
  const title = p.title.trim();
  const open = await db.agentFlag.findFirst({
    where: { conversationId: p.conversationId, resolvedAt: null, title },
    select: { id: true },
  });
  if (open) return { id: open.id, title, alreadyOpen: true };
  const flag = await db.agentFlag.create({
    data: {
      instanceId: p.instanceId,
      conversationId: p.conversationId,
      title,
      detail: p.detail?.trim() ? p.detail.trim() : null,
    },
    select: { id: true },
  });
  return { id: flag.id, title, alreadyOpen: false };
}
