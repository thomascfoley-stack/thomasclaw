import { db } from "~/server/clients/db";
import { instanceOwner, itemBeginnings } from "~/server/memory";
import { listInstanceBuckets } from "./bucket-service";
import type { GetHydraGraphOutput } from "./getHydraGraph.schema";
import { buildBuiltInGraph } from "./memory-graph-built-in";

// Reads what the built-in graph is drawn from. The items come first, because
// without any there is nothing to draw, and only the newest of them.
export async function builtInGraph(instance: {
  id: string;
  activeMemoryBucket: string;
}): Promise<GetHydraGraphOutput> {
  const { items, total } = await itemBeginnings(instanceOwner(instance.id));
  const savedBy = [
    ...new Set(items.flatMap((item) => item.conversationId ?? [])),
  ];
  const [buckets, chats, sources] =
    items.length === 0
      ? [[], [], []]
      : await Promise.all([
          listInstanceBuckets(instance.id),
          db.conversation.findMany({
            where: {
              instanceId: instance.id,
              deletedAt: null,
              threadParentId: null,
              OR: [
                { isAgent: true },
                { id: { in: savedBy } },
                { threads: { some: { id: { in: savedBy } } } },
              ],
            },
            select: {
              id: true,
              title: true,
              isAgent: true,
              memoryBucket: true,
              threads: {
                where: { id: { in: savedBy } },
                select: { id: true },
              },
            },
            orderBy: [{ isAgent: "desc" }, { lastMessageAt: "desc" }],
          }),
          db.knowledgeSource.findMany({
            where: { instanceId: instance.id },
            select: {
              hydraId: true,
              bucketSlug: true,
              kind: true,
              appType: true,
            },
          }),
        ]);
  return {
    status: "ok",
    ...buildBuiltInGraph({
      items,
      total,
      buckets,
      chats: chats.map(({ threads, ...chat }) => ({
        ...chat,
        threadIds: threads.map((thread) => thread.id),
      })),
      defaultBucket: instance.activeMemoryBucket,
      sources,
    }),
  };
}
