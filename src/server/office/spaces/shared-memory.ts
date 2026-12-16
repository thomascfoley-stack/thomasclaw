import "server-only";
import { TRPCError } from "@trpc/server";
import {
  getItems,
  type MemoryClient,
  MemoryOwnerGoneError,
  memoryUsage,
  type NewDocument,
  removeItems,
  saveDocuments,
  spaceOwner,
  withOwnerTransaction,
} from "~/server/memory";
import {
  requireMemberWhileWriting,
  requireSpaceOwner,
  SPACE_NOT_FOUND,
  type SpaceMembership,
} from "./access";
import { recordSpaceItem, type SpaceItemRecord } from "./item-records";

// A space's memory in the app's own database: the content (~/server/memory)
// and the office_space_item row that lists it are written and deleted in one
// transaction, the memory first because it locks the space until the end.

async function inSpace<T>(
  spaceId: string,
  write: (tx: MemoryClient) => Promise<T>,
): Promise<T> {
  try {
    return await withOwnerTransaction(spaceOwner(spaceId), write);
  } catch (error) {
    if (error instanceof MemoryOwnerGoneError) {
      throw new TRPCError({ code: "NOT_FOUND", message: SPACE_NOT_FOUND });
    }
    throw error;
  }
}

// One thing a member shares.
export async function addSharedItem(params: {
  membership: SpaceMembership;
  document: NewDocument;
  item: Omit<SpaceItemRecord, "spaceId" | "hydraId" | "userId">;
}): Promise<{ id: string; clipped: boolean }> {
  const { space, userId } = params.membership;
  return inSpace(space.id, async (tx) => {
    const [saved] = await saveDocuments(
      spaceOwner(space.id),
      [params.document],
      tx,
    );
    if (!saved?.saved) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: saved?.error ?? "That couldn't be saved.",
      });
    }
    await requireMemberWhileWriting(tx, params.membership);
    const row = await recordSpaceItem(
      {
        ...params.item,
        spaceId: space.id,
        hydraId: params.document.id,
        userId,
      },
      tx,
    );
    // An id that isn't theirs: undo it.
    if (row.userId !== userId) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Somebody else shared that already.",
      });
    }
    return { id: row.id, clipped: saved.clipped === true };
  });
}

// Its owner or the space's owner takes an item out. Content that is already
// gone is fine.
export async function removeSharedItem(params: {
  membership: SpaceMembership;
  item: { id: string; hydraId: string; userId: string };
}): Promise<void> {
  const { membership, item } = params;
  await inSpace(membership.space.id, async (tx) => {
    await removeItems(
      spaceOwner(membership.space.id),
      "document",
      [item.hydraId],
      tx,
    );
    const now = await requireMemberWhileWriting(tx, membership);
    if (item.userId !== membership.userId) requireSpaceOwner(now);
    await tx.officeSpaceItem.deleteMany({ where: { id: item.id } });
  });
}

const AUTO_KINDS = ["bot_line", "smoke_break"];
const OLDEST_TO_CHECK = 250;

// What bots and nights wrote makes room for newer ones by itself
// (saveDocuments); their rows go in the same transaction, or the list would
// show things that aren't there any more.
async function forgetDropped(tx: MemoryClient, spaceId: string) {
  const owner = spaceOwner(spaceId);
  const { auto } = await memoryUsage(owner, tx);
  const full =
    auto.items >= auto.limitItems || auto.bytes >= 0.9 * auto.limitBytes;
  if (!full) return;
  const where = { spaceId, kind: { in: AUTO_KINDS } };
  const extra = (await tx.officeSpaceItem.count({ where })) - auto.items;
  if (extra <= 0) return;
  const oldest = await tx.officeSpaceItem.findMany({
    where,
    orderBy: { createdAt: "asc" },
    take: extra + OLDEST_TO_CHECK,
    select: { id: true, hydraId: true },
  });
  const kept = new Set(
    (
      await getItems(
        owner,
        "document",
        oldest.map((row) => row.hydraId),
        tx,
      )
    ).map((item) => item.id),
  );
  await tx.officeSpaceItem.deleteMany({
    where: {
      id: {
        in: oldest.filter((row) => !kept.has(row.hydraId)).map((row) => row.id),
      },
    },
  });
}

export type AutoItem = {
  document: NewDocument;
  item: Omit<SpaceItemRecord, "spaceId" | "hydraId">;
};

// What a seated bot or a night wrote. `allowed` looks, inside the transaction,
// at which of them may still be written. Answers with those that were, and why
// another wasn't.
export async function addAutoItems<T extends AutoItem>(
  spaceId: string,
  items: T[],
  allowed?: (tx: MemoryClient, items: T[]) => Promise<T[]>,
): Promise<{ items: T[]; error: string | null }> {
  if (items.length === 0) return { items: [], error: null };
  const owner = spaceOwner(spaceId);
  return inSpace(spaceId, async (tx) => {
    const results = await saveDocuments(
      owner,
      items.map(({ document }) => document),
      tx,
    );
    const saved = items.filter((_, i) => results[i]?.saved);
    const kept = allowed ? await allowed(tx, saved) : saved;
    await removeItems(
      owner,
      "document",
      saved
        .filter((item) => !kept.includes(item))
        .map(({ document }) => document.id),
      tx,
    );
    await tx.officeSpaceItem.createMany({
      data: kept.map(({ document, item }) => ({
        ...item,
        spaceId,
        hydraId: document.id,
        // The order in which the memory drops them.
        createdAt: document.at,
      })),
      skipDuplicates: true,
    });
    await forgetDropped(tx, spaceId);
    return {
      items: kept,
      error: results.find((result) => !result.saved)?.error ?? null,
    };
  });
}
