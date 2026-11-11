import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { HEARTBEAT_JOB_KIND } from "./agent/agent-identity";
import { messagePreview } from "./message-preview";

export const getConversations = protectedProcedure.query(async ({ ctx }) => {
  const userId = ctx.session.user.id;

  const instance = await db.composioClawInstance.findUnique({
    where: { userId },
    select: { id: true, activeConversationId: true },
  });

  if (!instance) {
    return { conversations: [], activeConversationId: null };
  }

  const rows = await db.conversation.findMany({
    where: { instanceId: instance.id },
    select: {
      id: true,
      title: true,
      lastMessageAt: true,
      activeRunStartedAt: true,
      personalityId: true,
      memoryBucket: true,
      memberIds: true,
      kind: true,
      isAgent: true,
      isQuick: true,
      agentRole: true,
      agentColor: true,
      agentShape: true,
      agentInstructions: true,
      agentOrder: true,
      _count: { select: { flags: { where: { resolvedAt: null } } } },
    },
    orderBy: { lastMessageAt: "desc" },
  });

  // Roster rows show the agent's latest line and whether its heartbeat is
  // on. Agents are few, so this is two small queries, not one per chat.
  const rosterIds = rows
    .filter((c) => c.isAgent || c.memberIds.length > 0)
    .map((c) => c.id);
  const [latest, heartbeats] =
    rosterIds.length === 0
      ? [[], []]
      : await Promise.all([
          db.message.findMany({
            where: {
              conversationId: { in: rosterIds },
              role: "assistant",
              messageType: "regular",
            },
            select: { conversationId: true, content: true },
            distinct: ["conversationId"],
            orderBy: [{ conversationId: "asc" }, { createdAt: "desc" }],
          }),
          db.cronJob.findMany({
            where: {
              instanceId: instance.id,
              kind: HEARTBEAT_JOB_KIND,
              conversationId: { in: rosterIds },
            },
            select: { conversationId: true, enabled: true },
          }),
        ]);
  const previews = new Map(
    latest.map((m) => [m.conversationId, messagePreview(m.content)]),
  );
  const beating = new Set(
    heartbeats.filter((job) => job.enabled).map((job) => job.conversationId),
  );
  const conversations = rows.map(({ _count, ...c }) => ({
    ...c,
    openFlags: _count.flags,
    preview: previews.get(c.id) ?? "",
    heartbeat: beating.has(c.id),
  }));

  return {
    conversations,
    activeConversationId: instance.activeConversationId,
  };
});
