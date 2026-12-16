import { z } from "zod";
import type { ItemKind } from "./items";
import type { MemoryClient, OwnerColumns } from "./owner";

// What a DELETE ... RETURNING says about an item. Only the DELETE itself knows
// whether a copy was made: it can be finished at that very moment.
export const removedRow = z.object({
  id: z.string(),
  kind: z.string(),
  indexedAt: z.date().nullable(),
});

// A person can have a copy of their memory in their own HydraDB. What is
// forgotten here goes on a list of ids still to be removed there.
export async function queueIndexRemovals(
  tx: MemoryClient,
  owner: OwnerColumns,
  removed: z.infer<typeof removedRow>[],
): Promise<void> {
  const { instanceId } = owner;
  const copied = removed.filter((item) => item.indexedAt !== null);
  if (instanceId === null || copied.length === 0) return;
  await tx.memoryIndexRemoval.createMany({
    data: copied.map((item) => ({
      instanceId,
      kind: item.kind,
      itemId: item.id,
    })),
    skipDuplicates: true,
  });
}

// An id that is saved again: its new text will replace the old copy instead.
// Until then the item counts as copied long ago, so that forgetting it before
// that puts the id back on the list.
export async function takeOverCopies(
  tx: MemoryClient,
  owner: OwnerColumns,
  kind: ItemKind,
  ids: string[],
): Promise<void> {
  if (owner.instanceId === null || ids.length === 0) return;
  await tx.$executeRaw`
    WITH waiting AS (
      DELETE FROM composio_claw_memory_index_removal
      WHERE "instanceId" = ${owner.instanceId} AND "kind" = ${kind}
        AND "itemId" = ANY(${ids}::text[])
      RETURNING "itemId"
    )
    UPDATE composio_claw_memory_item i SET "indexedAt" = 'epoch'
    FROM waiting
    WHERE i."ownerId" = ${owner.ownerId} AND i."kind" = ${kind}
      AND i."id" = waiting."itemId"
  `;
}
