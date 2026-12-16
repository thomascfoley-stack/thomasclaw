import type { MemoryIndexRemoval } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import {
  hydraDeleteCollection,
  hydraDeleteKnowledge,
  hydraDeleteMemories,
  HydraError,
} from "~/server/clients/hydradb";
import { instanceOwner, withOwnerLocked } from "../owner";
import { type Connection, isCurrent } from "./connection";
import { WHOLE_COPY } from "./ledger";
import { problemFrom, type Stop } from "./problems";

const MAX_PER_PASS = 2_000;
const BATCH = 25;

// What HydraDB answers when it can't remove all that was asked: it isn't there
// (404), it is still being indexed (409), or the request isn't right for one.
const ABOUT_AN_ITEM = [400, 404, 409, 413, 422];

// Which of these are gone there now.
async function remove(
  connection: Connection,
  kind: string,
  ids: string[],
  timeoutMs: number,
  until: number,
): Promise<string[]> {
  const call = { auth: connection.auth, timeoutMs };
  if (kind === WHOLE_COPY) {
    for (const name of ids) await hydraDeleteCollection(name, call);
    return ids;
  }
  try {
    const request = { collection: connection.collection, ids, ...call };
    const count = await (kind === "memory"
      ? hydraDeleteMemories(request)
      : hydraDeleteKnowledge(request));
    if (ids.length === 1 || count === ids.length) return ids;
  } catch (error) {
    const status = error instanceof HydraError ? (error.status ?? 0) : 0;
    if (!ABOUT_AN_ITEM.includes(status)) throw error;
    if (ids.length === 1) return status === 404 ? ids : [];
  }
  // One answer for all of them: ask about each.
  const gone: string[] = [];
  for (const id of ids) {
    if (Date.now() > until) break;
    gone.push(...(await remove(connection, kind, [id], timeoutMs, until)));
  }
  return gone;
}

// Takes what was removed off the list. One that was put back on it meanwhile
// has a new date and stays. One that was saved again meanwhile may have been
// copied just before this removal: it is sent once more.
async function settleRemoved(
  connection: Connection,
  kind: string,
  removed: MemoryIndexRemoval[],
): Promise<boolean> {
  const { instanceId } = connection;
  return withOwnerLocked(instanceOwner(instanceId), undefined, async (tx) => {
    if (!(await isCurrent(tx, connection))) return false;
    for (const { itemId, createdAt } of removed) {
      await tx.memoryIndexRemoval.deleteMany({
        where: { instanceId, kind, itemId, createdAt },
      });
    }
    await tx.$executeRaw`
      UPDATE composio_claw_memory_item SET "indexedAt" = 'epoch'
      WHERE "ownerId" = ${instanceId} AND "kind" = ${kind}
        AND "id" = ANY(${removed.map((row) => row.itemId)}::text[])
    `;
    return true;
  });
}

// Removes there what was forgotten here, and answers what stopped it, if
// anything did. What HydraDB is still indexing stays on the list for the next
// time.
export async function removeForgotten(
  connection: Connection,
  timeoutMs: number,
  until: number,
): Promise<Stop | null> {
  const waiting = await db.memoryIndexRemoval.findMany({
    where: { instanceId: connection.instanceId },
    orderBy: { createdAt: "asc" },
    take: MAX_PER_PASS,
  });
  for (const kind of [WHOLE_COPY, "memory", "document"]) {
    const rows = waiting.filter((row) => row.kind === kind);
    for (let at = 0; at < rows.length; at += BATCH) {
      if (Date.now() > until) return null;
      const batch = rows.slice(at, at + BATCH);
      const ids = batch.map((row) => row.itemId);
      let gone: string[];
      try {
        gone = await remove(connection, kind, ids, timeoutMs, until);
      } catch (error) {
        return problemFrom(
          error instanceof Error ? error : null,
          connection.auth,
        );
      }
      const removed = batch.filter((row) => gone.includes(row.itemId));
      if (removed.length === 0) continue;
      if (!(await settleRemoved(connection, kind, removed))) return "replaced";
    }
  }
  return null;
}
