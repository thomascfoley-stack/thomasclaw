import { decryptSecret, encryptSecret } from "~/server/clients/crypto";
import { db } from "~/server/clients/db";
import { hydraDeleteCollection } from "~/server/clients/hydradb";
import { instanceOwner, type MemoryClient, withOwnerLocked } from "../owner";
import { copyAll, inBackground, sleep } from "./background";
import { collectionFor, type Connection, savedConnection } from "./connection";
import { REQUEST_MS } from "./copy";
import {
  type CopyCounts,
  copyCounts,
  forgetRefusals,
  startOver,
} from "./ledger";
import { resumeSearch } from "./search";

const DELETE_MS = 10_000;

type OldCopy = {
  collection: string;
  // Null when the key can't be read any more.
  connection: Connection | null;
  stillCopying: boolean;
};

// The copy that belongs to what is saved now.
async function currentCopy(
  instanceId: string,
  tx: MemoryClient,
): Promise<OldCopy | null> {
  const { hydraApiKey, hydraDatabase, memoryCopySince } =
    await tx.composioClawInstance.findUniqueOrThrow({
      where: { id: instanceId },
      select: { hydraApiKey: true, hydraDatabase: true, memoryCopySince: true },
    });
  if (hydraApiKey === null || hydraDatabase === null) return null;
  if (memoryCopySince === null) return null;
  const { total, copied, refused } = await copyCounts(instanceId, tx);
  return {
    collection: collectionFor(instanceId, { hydraApiKey, hydraDatabase }),
    connection: await savedConnection(instanceId, tx),
    stillCopying: total > copied + refused,
  };
}

// Deletes a copy the person no longer uses. Answers the name of its collection
// when it couldn't be, for them to do it.
async function deleteCopy(old: OldCopy): Promise<string | null> {
  const { collection, connection, stillCopying } = old;
  if (!connection) return collection;
  const { auth } = connection;
  try {
    await hydraDeleteCollection(collection, { auth, timeoutMs: DELETE_MS });
  } catch {
    return collection;
  }
  // What was on its way at that moment would bring some of it back.
  if (stillCopying) {
    inBackground("deleting what came late", async () => {
      await sleep(REQUEST_MS + 2_000);
      await hydraDeleteCollection(collection, { auth, timeoutMs: DELETE_MS });
    });
  }
  return null;
}

function sameSecret(stored: string, secret: string): boolean {
  try {
    return decryptSecret(stored) === secret;
  } catch {
    return false;
  }
}

export type LeftBehind = {
  // The collection that couldn't be deleted in their HydraDB, if any.
  leftCollection: string | null;
};

// Saves a key that was already checked. With `copyMemory`, which says that the
// person was told, everything is copied to its database from the start. The same
// one again only tries once more. `deleteOldCopy` is about a copy in another
// database; in the same one it always goes.
export async function connectOwnIndex(
  instanceId: string,
  auth: { apiKey: string; database: string },
  options: { copyMemory: boolean; deleteOldCopy?: boolean },
): Promise<LeftBehind> {
  const old = await withOwnerLocked(
    instanceOwner(instanceId),
    undefined,
    async (tx) => {
      const before = await tx.composioClawInstance.findUniqueOrThrow({
        where: { id: instanceId },
        select: {
          hydraApiKey: true,
          hydraDatabase: true,
          memoryCopySince: true,
        },
      });
      const { hydraApiKey, hydraDatabase } = before;
      const sameDatabase = hydraDatabase === auth.database;
      const asked = sameDatabase ? before.memoryCopySince : null;
      const memoryCopySince = options.copyMemory
        ? (asked ?? new Date())
        : asked;
      if (
        sameDatabase &&
        hydraApiKey !== null &&
        sameSecret(hydraApiKey, auth.apiKey)
      ) {
        await tx.composioClawInstance.update({
          where: { id: instanceId },
          data: { memoryCopySince, memoryIndexError: null },
        });
        await forgetRefusals(tx, instanceId);
        return null;
      }
      const oldCopy = await currentCopy(instanceId, tx);
      await startOver(
        tx,
        instanceId,
        sameDatabase && oldCopy ? oldCopy.collection : null,
      );
      await tx.composioClawInstance.update({
        where: { id: instanceId },
        data: {
          hydraApiKey: encryptSecret(auth.apiKey),
          hydraDatabase: auth.database,
          memoryCopySince,
          memoryIndexError: null,
        },
      });
      return sameDatabase ? null : oldCopy;
    },
  );
  resumeSearch(instanceId);
  copyAll(instanceId);
  return {
    leftCollection: old && options.deleteOldCopy ? await deleteCopy(old) : null,
  };
}

// The person asks for a copy with the key they already have. False when there is
// none that works.
export async function startOwnCopy(instanceId: string): Promise<boolean> {
  await db.composioClawInstance.updateMany({
    where: { id: instanceId, hydraApiKey: { not: null }, memoryCopySince: null },
    data: { memoryCopySince: new Date() },
  });
  if (!(await savedConnection(instanceId))) return false;
  resumeSearch(instanceId);
  copyAll(instanceId);
  return true;
}

// Removes the key, and the copy in their HydraDB when they ask for it. The key
// goes in any case, also when HydraDB doesn't answer.
export async function disconnectOwnIndex(
  instanceId: string,
  options: { deleteCopy: boolean },
): Promise<LeftBehind> {
  const old = await withOwnerLocked(
    instanceOwner(instanceId),
    undefined,
    async (tx) => {
      const oldCopy = await currentCopy(instanceId, tx);
      await startOver(tx, instanceId, null);
      await tx.composioClawInstance.update({
        where: { id: instanceId },
        data: {
          hydraApiKey: null,
          hydraDatabase: null,
          memoryCopySince: null,
          memoryIndexError: null,
        },
      });
      return oldCopy;
    },
  );
  return {
    leftCollection: old && options.deleteCopy ? await deleteCopy(old) : null,
  };
}

export type OwnIndexStatus = CopyCounts & { problem: string | null };

// How far the copy is, for Settings.
export async function ownIndexStatus(
  instanceId: string,
): Promise<OwnIndexStatus | null> {
  const connection = await savedConnection(instanceId);
  if (!connection) return null;
  const counts = await copyCounts(instanceId);
  return { ...counts, problem: connection.problem };
}
