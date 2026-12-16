import { z } from "zod";
import {
  queueIndexRemovals,
  removedRow,
  takeOverCopies,
} from "./index-removal";
import type { ItemKind, MemoryMetadata } from "./items";
import { AUTO_LIMIT_BYTES, AUTO_LIMIT_ITEMS, LIMIT_MESSAGES } from "./limits";
import type { MemoryClient, MemoryOwner, OwnerColumns } from "./owner";
import { contentHash } from "./passages";
import {
  countSiteWrite,
  memoryUsage,
  type MemoryUsage,
  siteRefusal,
} from "./usage";
import { bytesOf, passagesOf, writePassages } from "./write-passages";

// An item ready to be written. What is undefined stays as it was when the
// item exists already.
export type ItemToWrite = {
  id: string;
  title: string;
  type: string;
  text: string;
  auto: boolean;
  url?: string;
  bucket?: string;
  metadata?: MemoryMetadata;
  conversationId?: string;
  at?: Date;
};

export type WriteResult = {
  id: string;
  saved: boolean;
  // It was there already, the same, and nothing was written.
  unchanged?: true;
  // Why it wasn't saved, in words for the person.
  error?: string;
};

const stored = {
  id: true,
  title: true,
  type: true,
  url: true,
  bucket: true,
  metadata: true,
  auto: true,
  contentHash: true,
  sizeBytes: true,
} as const;

type Stored = {
  title: string;
  type: string;
  url: string | null;
  bucket: string | null;
  metadata: MemoryMetadata;
  auto: boolean;
  contentHash: string;
  sizeBytes: number;
};

const storedMetadata = z.record(z.string()).catch({});

function sameTags(a: MemoryMetadata, b: MemoryMetadata): boolean {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k])
  );
}

function isSame(before: Stored, item: ItemToWrite, hash: string): boolean {
  return (
    before.contentHash === hash &&
    before.title === item.title &&
    before.type === item.type &&
    before.auto === item.auto &&
    (item.url === undefined || before.url === item.url) &&
    (item.bucket === undefined || before.bucket === item.bucket) &&
    (item.metadata === undefined || sameTags(before.metadata, item.metadata))
  );
}

// Counts the item in, or says why there is no room for it. Making an item
// smaller is always allowed. Feeds are never refused for their own limit: the
// oldest make room afterwards.
function takeRoom(
  usage: MemoryUsage,
  item: ItemToWrite,
  bytes: number,
  before: Stored | undefined,
): string | null {
  const room = item.auto ? usage.auto : usage;
  const inPlace = before?.auto === item.auto;
  const extra = inPlace ? bytes - before.sizeBytes : bytes;
  if (!item.auto && !inPlace && room.items + 1 > room.limitItems) {
    return LIMIT_MESSAGES.ownerItems;
  }
  if (!item.auto && extra > 0 && room.bytes + extra > room.limitBytes) {
    return LIMIT_MESSAGES.ownerBytes;
  }
  room.bytes += extra;
  if (!inPlace) room.items += 1;
  if (before && !inPlace) {
    const left = before.auto ? usage.auto : usage;
    left.bytes -= before.sizeBytes;
    left.items -= 1;
  }
  return null;
}

async function dropOldestAuto(
  tx: MemoryClient,
  owner: OwnerColumns,
): Promise<string[]> {
  const dropped = z.array(removedRow).parse(
    await tx.$queryRaw`
      DELETE FROM composio_claw_memory_item i
      USING (
        SELECT
          "kind", "id",
          row_number() OVER newest AS place,
          sum("sizeBytes") OVER newest AS bytes
        FROM composio_claw_memory_item
        WHERE "ownerId" = ${owner.ownerId} AND "auto"
        WINDOW newest AS (
          ORDER BY "createdAt" DESC, "updatedAt" DESC, "id"
          ROWS UNBOUNDED PRECEDING
        )
      ) ranked
      WHERE i."ownerId" = ${owner.ownerId}
        AND i."kind" = ranked."kind" AND i."id" = ranked."id"
        AND (ranked.place > ${AUTO_LIMIT_ITEMS} OR ranked.bytes > ${AUTO_LIMIT_BYTES})
      RETURNING i."id", i."kind", i."indexedAt"
    `,
  );
  await queueIndexRemovals(tx, owner, dropped);
  return dropped.map((row) => row.id);
}

// Writes items of one kind for an owner that is already locked
// (withOwnerLocked). Nothing here makes the transaction fail for one item:
// an item without room is an answer, and the others are written.
export async function writeItems(
  tx: MemoryClient,
  owner: MemoryOwner,
  columns: OwnerColumns,
  kind: ItemKind,
  items: ItemToWrite[],
): Promise<WriteResult[]> {
  const { ownerId, instanceId, spaceId } = columns;
  const noRoomOnSite = await siteRefusal(kind, tx);
  const usage = await memoryUsage(owner, tx);
  const rows = await tx.memoryItem.findMany({
    where: { ownerId, kind, id: { in: items.map((item) => item.id) } },
    select: stored,
  });
  const existing = new Map<string, Stored>(
    rows.map((row) => [
      row.id,
      { ...row, metadata: storedMetadata.parse(row.metadata) },
    ]),
  );
  const created: string[] = [];
  const results: WriteResult[] = [];

  for (const item of items) {
    const { id, at, text, ...row } = item;
    const before = existing.get(id);
    const hash = contentHash(text);
    if (before && isSame(before, item, hash)) {
      results.push({ id, saved: true, unchanged: true });
      continue;
    }
    const passages =
      before?.contentHash === hash && before.title === item.title
        ? null
        : passagesOf(kind, item);
    const bytesBefore = before?.sizeBytes ?? 0;
    const bytes = passages ? bytesOf(passages) : bytesBefore;
    const refusal =
      (bytes > bytesBefore ? noRoomOnSite : null) ??
      takeRoom(usage, item, bytes, before);
    if (refusal) {
      results.push({ id, saved: false, error: refusal });
      continue;
    }

    const data = {
      ...row,
      contentHash: hash,
      sizeBytes: bytes,
      ...(at ? { createdAt: at } : {}),
    };
    const key = { ownerId, kind, id };
    if (before) {
      await tx.memoryItem.update({ where: { ownerId_kind_id: key }, data });
    } else {
      await tx.memoryItem.create({
        data: { ...key, instanceId, spaceId, ...data },
      });
      created.push(id);
    }
    if (passages) {
      await writePassages(tx, ownerId, kind, id, passages);
      countSiteWrite(bytes);
    }
    existing.set(id, {
      ...row,
      url: item.url ?? before?.url ?? null,
      bucket: item.bucket ?? before?.bucket ?? null,
      metadata: item.metadata ?? before?.metadata ?? {},
      contentHash: hash,
      sizeBytes: bytes,
    });
    results.push({ id, saved: true });
  }

  await takeOverCopies(tx, columns, kind, created);
  const { auto } = usage;
  if (auto.items > auto.limitItems || auto.bytes > auto.limitBytes) {
    const dropped = new Set(await dropOldestAuto(tx, columns));
    return results.map((result) =>
      result.saved && dropped.has(result.id)
        ? { id: result.id, saved: false, error: LIMIT_MESSAGES.autoOld }
        : result,
    );
  }
  return results;
}
