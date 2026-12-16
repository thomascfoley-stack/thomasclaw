import { z } from "zod";
import { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { Buckets } from "./buckets";
import { itemRow, type ItemKind, type MemoryItemInfo } from "./items";
import { ownerColumns, type MemoryClient, type MemoryOwner } from "./owner";
import { PASSAGE_CHARS } from "./passages";
import { getItems, type StoredItem } from "./read";

// An item with only the beginning of its text.
export type ItemBeginning = MemoryItemInfo & {
  beginning: string;
  // Written by a machine feed.
  auto: boolean;
};

// Of each sort the newest, so that a busy feed can't push out what somebody
// saved themselves.
const MAX_ITEMS: { kind: ItemKind; auto: boolean; items: number }[] = [
  { kind: "memory", auto: false, items: 1_500 },
  { kind: "document", auto: false, items: 1_000 },
  { kind: "document", auto: true, items: 500 },
];
// All the text that is read, whatever there is. Few items are read further.
const MAX_CHARS = 1_000_000;
const MAX_ITEM_CHARS = 6_000;

const beginningRow = itemRow.extend({
  beginning: z.string(),
  auto: z.boolean(),
});

// What the memory graph is drawn from: the newest items and how each begins.
// `total` counts the ones left out too.
export async function itemBeginnings(
  owner: MemoryOwner,
  client: MemoryClient = db,
): Promise<{ items: ItemBeginning[]; total: number }> {
  const columns = ownerColumns(owner);
  const { ownerId } = columns;
  const total = await client.memoryItem.count({ where: { ownerId } });
  if (total === 0) return { items: [], total };

  const most = MAX_ITEMS.reduce((sum, { items }) => sum + items, 0);
  const chars = Math.min(
    MAX_ITEM_CHARS,
    Math.floor(MAX_CHARS / Math.min(total, most)),
  );
  const newest = MAX_ITEMS.map(
    ({ kind, auto, items }) => Prisma.sql`(
      SELECT * FROM composio_claw_memory_item
      WHERE "ownerId" = ${ownerId} AND "kind" = ${kind} AND "auto" = ${auto}
      ORDER BY "createdAt" DESC, "id"
      LIMIT ${items}
    )`,
  );
  const buckets = await Buckets.of(client, columns);
  const rows = z.array(beginningRow).parse(
    await client.$queryRaw`
      WITH newest AS MATERIALIZED (${Prisma.join(newest, " UNION ALL ")})
      SELECT
        i."id", i."kind", i."title", i."type", i."url", i."bucket", i."metadata",
        i."conversationId", i."createdAt", i."updatedAt", i."auto",
        COALESCE(p."text", '') AS beginning
      FROM newest i
      LEFT JOIN LATERAL (
        SELECT left(string_agg("text", '' ORDER BY "seq"), ${chars}) AS "text"
        FROM composio_claw_memory_passage
        WHERE "ownerId" = ${ownerId} AND "kind" = i."kind" AND "itemId" = i."id"
          AND "seq" <= ${Math.floor(chars / PASSAGE_CHARS)}
      ) p ON TRUE
      ORDER BY i."createdAt" DESC, i."id"
    `,
  );
  return {
    items: rows.map(({ createdAt, bucket, ...row }) => ({
      ...row,
      bucket: row.kind === "memory" ? buckets.shown(bucket) : null,
      at: createdAt,
    })),
    total,
  };
}

// What these chats saved, newest first.
export async function itemsFromChats(
  owner: MemoryOwner,
  conversationIds: string[],
  limit: number,
  client: MemoryClient = db,
): Promise<StoredItem[]> {
  const { ownerId } = ownerColumns(owner);
  const rows = await client.memoryItem.findMany({
    where: { ownerId, conversationId: { in: conversationIds } },
    select: { id: true, kind: true },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: limit,
  });
  const idsOf = (kind: ItemKind) =>
    rows.flatMap((row) => (row.kind === kind ? [row.id] : []));
  const memories = await getItems(owner, "memory", idsOf("memory"), client);
  const documents = await getItems(
    owner,
    "document",
    idsOf("document"),
    client,
  );
  return [...memories, ...documents].sort(
    (a, b) => b.at.getTime() - a.at.getTime(),
  );
}
