import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { getThreadsInput } from "./getThreads.schema";
import { messagePreview } from "./message-preview";

// The threads that hang off one chat, newest activity first, each with the
// message it replies to, how many replies it holds and its latest line.
export const getThreads = protectedProcedure
  .input(getThreadsInput)
  .query(async ({ input, ctx }) => {
    const userId = ctx.session.user.id;
    const instance = await db.composioClawInstance.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!instance) return { threads: [] };

    const rows = await db.conversation.findMany({
      where: {
        instanceId: instance.id,
        threadParentId: input.conversationId,
        deletedAt: null,
        // A deleted agent's threads are hidden with it.
        threadParent: { deletedAt: null },
      },
      select: {
        id: true,
        title: true,
        threadRootMessageId: true,
        lastMessageAt: true,
        activeRunStartedAt: true,
        _count: { select: { messages: { where: { messageType: "regular" } } } },
      },
      orderBy: { lastMessageAt: "desc" },
    });
    if (rows.length === 0) return { threads: [] };

    const ids = rows.map((row) => row.id);
    const rootIds = rows
      .map((row) => row.threadRootMessageId)
      .filter((id): id is string => !!id);
    const [latest, roots] = await Promise.all([
      db.message.findMany({
        where: { conversationId: { in: ids }, messageType: "regular" },
        select: { conversationId: true, content: true },
        distinct: ["conversationId"],
        orderBy: [{ conversationId: "asc" }, { createdAt: "desc" }],
      }),
      rootIds.length === 0
        ? Promise.resolve([])
        : db.message.findMany({
            where: { id: { in: rootIds }, conversationId: input.conversationId },
            select: { id: true, role: true, content: true },
          }),
    ]);
    const previews = new Map(
      latest.map((m) => [m.conversationId, messagePreview(m.content)]),
    );
    const rootById = new Map(roots.map((m) => [m.id, m]));

    return {
      threads: rows.map(({ _count, threadRootMessageId, ...row }) => {
        const root = threadRootMessageId
          ? rootById.get(threadRootMessageId)
          : undefined;
        return {
          ...row,
          rootMessageId: root?.id ?? null,
          rootRole: root?.role ?? null,
          rootPreview: root ? messagePreview(root.content, 400) : "",
          replies: _count.messages,
          preview: previews.get(row.id) ?? "",
        };
      }),
    };
  });
