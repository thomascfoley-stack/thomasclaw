import { z } from "zod";
import { queueIndexRemovals, removedRow } from "./index-removal";
import type { ItemKind, MemoryMetadata } from "./items";
import {
  LIMIT_MESSAGES,
  MAX_DOCUMENT_CHARS,
  MAX_ID_CHARS,
  MAX_MEMORY_CHARS,
  MAX_TAGS_CHARS,
  MAX_URL_CHARS,
  MemoryLimitError,
} from "./limits";
import { copySoon } from "./own-index/background";
import {
  type MemoryClient,
  type MemoryOwner,
  MemoryOwnerGoneError,
  ownerColumns,
  withOwnerLocked,
} from "./owner";
import { cleanText, storable, titleFrom } from "./passages";
import { type ItemToWrite, writeItems, type WriteResult } from "./write-items";

export type NewMemory = {
  // Saving the same id again replaces the memory.
  id: string;
  text: string;
  bucket: string;
  // As for a document.
  at?: Date;
  metadata?: MemoryMetadata;
  // The chat or agent thread that saved it.
  conversationId?: string;
};

export type NewDocument = {
  // Saving the same id again replaces the document.
  id: string;
  title: string;
  // Our own category, e.g. "file", "webpage", "note".
  type: string;
  text: string;
  url?: string;
  // When the thing happened; the moment it is first saved when left out.
  at?: Date;
  metadata?: MemoryMetadata;
  // Written by a machine feed: the oldest are dropped to make room.
  auto?: boolean;
};

export type SavedDocument = WriteResult & {
  // Only the first MAX_DOCUMENT_CHARS characters were kept.
  clipped?: true;
};

const storableIfAny = (text: string | undefined) => text && storable(text);

// One odd character anywhere in an item would fail the whole transaction.
function storableItem(item: ItemToWrite): ItemToWrite {
  const year = item.at?.getUTCFullYear() ?? 0;
  return {
    ...item,
    id: storable(item.id),
    type: storable(item.type),
    url: storableIfAny(item.url),
    bucket: storableIfAny(item.bucket),
    conversationId: storableIfAny(item.conversationId),
    metadata:
      item.metadata &&
      Object.fromEntries(
        Object.entries(item.metadata).map(([key, value]) => [
          storable(key),
          storable(value),
        ]),
      ),
    // Postgres can't keep other years, and an invalid date has none.
    at: year >= 1 && year <= 9999 ? item.at : undefined,
  };
}

// Why an item can't be saved however much room there is, or null.
function problemWith(item: ItemToWrite): string | null {
  if (!item.text) return LIMIT_MESSAGES.noText;
  if (item.id.length > MAX_ID_CHARS) return LIMIT_MESSAGES.longId;
  if ((item.url?.length ?? 0) > MAX_URL_CHARS) return LIMIT_MESSAGES.longUrl;
  if (JSON.stringify(item.metadata ?? {}).length > MAX_TAGS_CHARS) {
    return LIMIT_MESSAGES.longTags;
  }
  return null;
}

// Saves one memory, or throws: MemoryLimitError when there is no room, with a
// message for the person, and MemoryOwnerGoneError when the account is gone.
// Text over MAX_MEMORY_CHARS is cut.
export async function saveMemoryItem(
  owner: MemoryOwner,
  memory: NewMemory,
  tx?: MemoryClient,
): Promise<{ id: string; unchanged?: true }> {
  ownerColumns(owner);
  const { text } = cleanText(memory.text, MAX_MEMORY_CHARS);
  if (!text) throw new Error("Nothing to remember - the memory was empty.");
  const item = storableItem({
    ...memory,
    text,
    title: titleFrom(text),
    type: "memory",
    auto: false,
  });
  const problem = problemWith(item);
  if (problem) throw new Error(problem);
  const [result] = await withOwnerLocked(owner, tx, (client, columns) =>
    writeItems(client, owner, columns, "memory", [item]),
  );
  if (!result?.saved) throw new MemoryLimitError(result?.error);
  if (!result.unchanged) copySoon(owner);
  return {
    id: memory.id,
    ...(result.unchanged ? { unchanged: true as const } : {}),
  };
}

// Saves documents and answers for each, in order. One that can't be saved
// doesn't stop the others.
export async function saveDocuments(
  owner: MemoryOwner,
  documents: NewDocument[],
  tx?: MemoryClient,
): Promise<SavedDocument[]> {
  ownerColumns(owner);
  if (documents.length === 0) return [];
  const prepared = documents.map((document) => {
    const { text, clipped } = cleanText(document.text, MAX_DOCUMENT_CHARS);
    const item = storableItem({
      ...document,
      text,
      title: titleFrom(document.title) || titleFrom(text),
      auto: document.auto ?? false,
    });
    return { id: document.id, item, clipped, problem: problemWith(item) };
  });
  const good = prepared.flatMap(({ item, problem }) => (problem ? [] : [item]));

  const written =
    good.length === 0
      ? []
      : await withOwnerLocked(owner, tx, (client, columns) =>
          writeItems(client, owner, columns, "document", good),
        );
  if (written.some((item) => item.saved && !item.unchanged)) copySoon(owner);
  return prepared.map(({ id, clipped, problem }) => {
    if (problem) return { id, saved: false, error: problem };
    const result = { saved: false, ...written.shift(), id };
    return clipped && result.saved ? { ...result, clipped: true } : result;
  });
}

const OLD_ROW_PREFIX = "mem_";

// Forgets items, with everything stored about them. Answers how many there
// were; none is fine.
export async function removeItems(
  owner: MemoryOwner,
  kind: ItemKind,
  ids: string[],
  tx?: MemoryClient,
): Promise<number> {
  ownerColumns(owner);
  if (ids.length === 0) return 0;
  const wanted = ids.map(storable);
  try {
    const count = await withOwnerLocked(owner, tx, async (client, columns) => {
      const removed = z.array(removedRow).parse(
        await client.$queryRaw`
          DELETE FROM composio_claw_memory_item
          WHERE "ownerId" = ${columns.ownerId} AND "kind" = ${kind}
            AND "id" = ANY(${wanted}::text[])
          RETURNING "id", "kind", "indexedAt"
        `,
      );
      await queueIndexRemovals(client, columns, removed);
      // The row it was copied from, in the table from before.
      if (kind === "memory" && columns.instanceId !== null) {
        await client.memory.deleteMany({
          where: {
            instanceId: columns.instanceId,
            id: {
              in: wanted
                .filter((id) => id.startsWith(OLD_ROW_PREFIX))
                .map((id) => id.slice(OLD_ROW_PREFIX.length)),
            },
          },
        });
      }
      return removed.length;
    });
    if (count > 0) copySoon(owner);
    return count;
  } catch (error) {
    if (error instanceof MemoryOwnerGoneError) return 0;
    throw error;
  }
}

// A bucket was deleted: its memories go to another one. Answers how many.
export async function moveBucket(
  instanceId: string,
  from: string,
  to: string,
  tx: MemoryClient,
): Promise<number> {
  const owner = { instanceId };
  const count = await withOwnerLocked(
    owner,
    tx,
    async (client, { ownerId }) => {
      const moved = await client.memoryItem.updateMany({
        where: { ownerId, kind: "memory", bucket: from },
        data: { bucket: to },
      });
      return moved.count;
    },
  );
  if (count > 0) copySoon(owner);
  return count;
}
