import { createHash } from "node:crypto";
import { decryptSecret } from "~/server/clients/crypto";
import { db } from "~/server/clients/db";
import { type HydraAuth, isHydraConfigured } from "~/server/clients/hydradb";
import type { MemoryClient } from "../owner";

// A person's own HydraDB, as Settings has it. The key in it never goes into a
// log, an error or an answer.
export type Connection = {
  instanceId: string;
  auth: HydraAuth;
  // Where their copy is. The name is new each time a key is saved, so a copy
  // always starts empty, whatever an earlier one left there or is still being
  // deleted, and nothing else in their database can have it.
  collection: string;
  // Why copying failed the last time, in words for them.
  problem: string | null;
  // The columns as they are stored, to tell whether it is still this one.
  saved: { hydraApiKey: string; hydraDatabase: string };
};

export function collectionFor(
  instanceId: string,
  saved: Connection["saved"],
): string {
  const name = createHash("sha256")
    .update(
      JSON.stringify([instanceId, saved.hydraDatabase, saved.hydraApiKey]),
    )
    .digest("hex");
  return `claw_memory_${name.slice(0, 20)}`;
}

// What is saved, whether or not it is in use. Null without a key and a
// database, when the key can't be read any more, or when the person didn't ask
// for a copy: they gave it for something else (Ultra Agent).
export async function savedConnection(
  instanceId: string,
  client: MemoryClient = db,
): Promise<Connection | null> {
  const row = await client.composioClawInstance.findUnique({
    where: { id: instanceId },
    select: {
      hydraApiKey: true,
      hydraDatabase: true,
      memoryCopySince: true,
      memoryIndexError: true,
    },
  });
  const database = row?.hydraDatabase?.trim();
  if (!row?.hydraApiKey || !row.hydraDatabase || !database) return null;
  if (!row.memoryCopySince) return null;
  const saved = {
    hydraApiKey: row.hydraApiKey,
    hydraDatabase: row.hydraDatabase,
  };
  let apiKey: string;
  try {
    apiKey = decryptSecret(row.hydraApiKey);
  } catch {
    return null;
  }
  if (!apiKey) return null;
  return {
    instanceId,
    auth: { apiKey, database },
    collection: collectionFor(instanceId, saved),
    problem: row.memoryIndexError,
    saved,
  };
}

// The one to copy to and search. None where the site has a HydraDB for
// everybody: that one is the memory then.
export async function ownConnection(
  instanceId: string,
): Promise<Connection | null> {
  return isHydraConfigured() ? null : savedConnection(instanceId);
}

// Whether the person still has this one: they can replace or remove the key
// while a copy is being made. Ask with the owner locked, or it can change
// right after the answer.
export async function isCurrent(
  client: MemoryClient,
  { instanceId, saved }: Connection,
): Promise<boolean> {
  const same = await client.composioClawInstance.count({
    where: { id: instanceId, ...saved },
  });
  return same > 0;
}

// Says in Settings why copying fails, or with null that it works.
export async function recordProblem(
  connection: Connection,
  problem: string | null,
): Promise<void> {
  if (connection.problem === problem) return;
  await db.composioClawInstance.updateMany({
    where: { id: connection.instanceId, ...connection.saved },
    data: { memoryIndexError: problem },
  });
}
