import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { Buckets } from "./buckets";
import {
  itemColumns,
  itemRow,
  type ItemKind,
  type MemoryItemInfo,
} from "./items";
import { ownerColumns, type MemoryClient, type MemoryOwner } from "./owner";
import { storable } from "./passages";

// An item with its whole text.
export type StoredItem = MemoryItemInfo & { text: string };

const select = {
  ...itemColumns,
  passages: { select: { text: true }, orderBy: { seq: "asc" } },
} satisfies Prisma.MemoryItemSelect;

type Row = Prisma.MemoryItemGetPayload<{ select: typeof select }>;

function toItem(row: Row, buckets: Buckets): StoredItem {
  const { createdAt, bucket, ...item } = itemRow.parse(row);
  return {
    ...item,
    bucket: item.kind === "memory" ? buckets.shown(bucket) : null,
    at: createdAt,
    text: row.passages.map((passage) => passage.text).join(""),
  };
}

export type MemoryPage = {
  items: StoredItem[];
  hasNext: boolean;
  total: number;
};

// Memories, newest first. `page` starts at 1. General also has the memories
// whose bucket is gone.
export async function listMemories(
  owner: MemoryOwner,
  options: { buckets?: string[]; page: number; limit: number },
  client: MemoryClient = db,
): Promise<MemoryPage> {
  const columns = ownerColumns(owner);
  const buckets = await Buckets.of(client, columns);
  const where: Prisma.MemoryItemWhereInput = {
    ownerId: columns.ownerId,
    kind: "memory",
    ...(options.buckets ? buckets.where(options.buckets) : {}),
  };
  const total = await client.memoryItem.count({ where });
  const rows = await client.memoryItem.findMany({
    where,
    select,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    skip: (options.page - 1) * options.limit,
    take: options.limit,
  });
  return {
    items: rows.map((row) => toItem(row, buckets)),
    hasNext: options.page * options.limit < total,
    total,
  };
}

// The buckets with a memory in them.
export async function usedBuckets(
  owner: MemoryOwner,
  client: MemoryClient = db,
): Promise<Set<string>> {
  const columns = ownerColumns(owner);
  const buckets = await Buckets.of(client, columns);
  const rows = await client.memoryItem.groupBy({
    by: ["bucket"],
    where: { ownerId: columns.ownerId, kind: "memory" },
  });
  return new Set(rows.map((row) => buckets.shown(row.bucket)));
}

// The items that exist among these ids, in no particular order.
export async function getItems(
  owner: MemoryOwner,
  kind: ItemKind,
  ids: string[],
  client: MemoryClient = db,
): Promise<StoredItem[]> {
  const columns = ownerColumns(owner);
  if (ids.length === 0) return [];
  const buckets = await Buckets.of(client, columns);
  const rows = await client.memoryItem.findMany({
    where: { ownerId: columns.ownerId, kind, id: { in: ids.map(storable) } },
    select,
  });
  return rows.map((row) => toItem(row, buckets));
}

// Which of these ids are there, without reading their text.
export async function storedIds(
  owner: MemoryOwner,
  kind: ItemKind,
  ids: string[],
  client: MemoryClient = db,
): Promise<Set<string>> {
  const { ownerId } = ownerColumns(owner);
  if (ids.length === 0) return new Set();
  const rows = await client.memoryItem.findMany({
    where: { ownerId, kind, id: { in: ids.map(storable) } },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}

// Every memory in the order of its id, a batch at a time, for copying them
// elsewhere: pass the last id of a batch to get the next. `changedSince` leaves
// out the ones that are still as they were then.
export async function memoriesAfter(
  owner: MemoryOwner,
  options: { after?: string; changedSince?: Date; limit: number },
  client: MemoryClient = db,
): Promise<StoredItem[]> {
  const columns = ownerColumns(owner);
  const buckets = await Buckets.of(client, columns);
  const rows = await client.memoryItem.findMany({
    where: {
      ownerId: columns.ownerId,
      kind: "memory",
      ...(options.after === undefined ? {} : { id: { gt: options.after } }),
      ...(options.changedSince
        ? { updatedAt: { gt: options.changedSince } }
        : {}),
    },
    select,
    orderBy: { id: "asc" },
    take: options.limit,
  });
  return rows.map((row) => toItem(row, buckets));
}
