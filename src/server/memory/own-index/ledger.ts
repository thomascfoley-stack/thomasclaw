import { z } from "zod";
import { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import type { ItemKind } from "../items";
import { instanceOwner, type MemoryClient, withOwnerLocked } from "../owner";
import { type Connection, isCurrent, savedConnection } from "./connection";

// What is copied is kept in indexedAt of each item, next to its updatedAt:
//   null       never sent
//   before it  to be sent; 1970 when a copy can be there already
//   after it   copied
//   the same   refused the way it is now: sent again only once it changes

const toSend = (item: string) =>
  Prisma.raw(
    `(${item}"indexedAt" IS NULL OR ${item}"indexedAt" < ${item}"updatedAt")`,
  );

// A request of more than this takes too long.
const MAX_BATCH_BYTES = 2_000_000;

// The next items to send, or null when the person has another connection by
// now. They count as maybe copied from here on: if the answer is lost, or this
// process is, then forgetting one still removes it there.
export async function nextToSend(
  connection: Connection,
  kind: ItemKind,
  options: { limit: number; newestFirst: boolean; skip: string[] },
): Promise<string[] | null> {
  const { instanceId } = connection;
  const order = options.newestFirst ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  return withOwnerLocked(instanceOwner(instanceId), undefined, async (tx) => {
    if (!(await isCurrent(tx, connection))) return null;
    const rows = z.array(z.object({ id: z.string() })).parse(
      await tx.$queryRaw`
        WITH waiting AS (
          SELECT
            "id", row_number() OVER queue AS place,
            sum("sizeBytes") OVER queue AS bytes
          FROM composio_claw_memory_item
          WHERE "ownerId" = ${instanceId} AND "instanceId" = ${instanceId}
            AND "kind" = ${kind} AND ${toSend("")}
            AND NOT ("id" = ANY(${options.skip}::text[]))
          WINDOW queue AS (ORDER BY "updatedAt" ${order}, "id")
        )
        UPDATE composio_claw_memory_item i
        SET "indexedAt" = COALESCE(i."indexedAt", 'epoch')
        FROM waiting
        WHERE i."ownerId" = ${instanceId} AND i."kind" = ${kind}
          AND i."id" = waiting."id"
          AND (
            place = 1
            OR (place <= ${options.limit} AND bytes <= ${MAX_BATCH_BYTES})
          )
        RETURNING i."id"
      `,
    );
    return rows.map((row) => row.id);
  });
}

// "unsure": HydraDB didn't say, so it is sent again another time.
export type Outcome = "copied" | "refused" | "unsure";
export type Sent = { id: string; updatedAt: Date; outcome: Outcome };

// Writes down what became of items that were sent as they were at `readAt`.
// One that changed since is sent again, and one that was forgotten since goes
// on the list of what to remove. Answers false when the person has another
// connection by now.
export async function settle(
  connection: Connection,
  kind: ItemKind,
  sent: Sent[],
  readAt: Date,
): Promise<boolean> {
  const { instanceId } = connection;
  const ids = sent.map((item) => item.id);
  const versions = sent.map((item) => item.updatedAt.toISOString());
  const outcomes = sent.map((item) => item.outcome);
  return withOwnerLocked(instanceOwner(instanceId), undefined, async (tx) => {
    if (!(await isCurrent(tx, connection))) {
      await queueOldCopy(tx, connection);
      return false;
    }
    await tx.$executeRaw`
      UPDATE composio_claw_memory_item i
      SET "indexedAt" = CASE
        WHEN sent.version::timestamp <> i."updatedAt" THEN 'epoch'
        WHEN sent.outcome = 'refused' THEN i."updatedAt"
        ELSE GREATEST(
          ${readAt.toISOString()}::timestamp,
          i."updatedAt" + interval '1 millisecond'
        )
      END
      FROM unnest(${ids}::text[], ${versions}::text[], ${outcomes}::text[])
        sent("id", version, outcome)
      WHERE i."ownerId" = ${instanceId} AND i."kind" = ${kind}
        AND i."id" = sent."id" AND sent.outcome <> 'unsure'
    `;
    // A new date for one that is on the list already: whoever is removing it
    // right now removed what was there before this copy.
    await tx.$executeRaw`
      INSERT INTO composio_claw_memory_index_removal AS r
        ("instanceId", "kind", "itemId")
      SELECT ${instanceId}, ${kind}, gone."id"
      FROM unnest(${ids}::text[]) gone("id")
      WHERE NOT EXISTS (
        SELECT 1 FROM composio_claw_memory_item i
        WHERE i."ownerId" = ${instanceId} AND i."kind" = ${kind}
          AND i."id" = gone."id"
      )
      ON CONFLICT ("instanceId", "kind", "itemId") DO UPDATE
      SET "createdAt" = GREATEST(
        EXCLUDED."createdAt", r."createdAt" + interval '1 millisecond'
      )
    `;
    return true;
  });
}

// A whole earlier copy in the same database, on the list of what to remove.
export const WHOLE_COPY = "collection";

const listWholeCopy = (
  tx: MemoryClient,
  instanceId: string,
  collection: string,
) => tx.$executeRaw`
  INSERT INTO composio_claw_memory_index_removal AS r
    ("instanceId", "kind", "itemId")
  VALUES (${instanceId}, ${WHOLE_COPY}, ${collection})
  ON CONFLICT ("instanceId", "kind", "itemId") DO UPDATE
  SET "createdAt" = GREATEST(
    EXCLUDED."createdAt", r."createdAt" + interval '1 millisecond'
  )
`;

// What was just sent may have arrived after that copy was removed.
async function queueOldCopy(tx: MemoryClient, old: Connection): Promise<void> {
  const now = await savedConnection(old.instanceId, tx);
  if (now?.saved.hydraDatabase !== old.saved.hydraDatabase) return;
  await listWholeCopy(tx, old.instanceId, old.collection);
}

// Starts over for a key that was just saved. `oldCopy` is the one to remove
// because it is in the same database. Nothing here can reach one that is in
// another.
export async function startOver(
  tx: MemoryClient,
  instanceId: string,
  oldCopy: string | null,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE composio_claw_memory_item SET "indexedAt" = NULL
    WHERE "ownerId" = ${instanceId} AND "indexedAt" IS NOT NULL
  `;
  // Single items still to be removed go with the copy they are in.
  await tx.memoryIndexRemoval.deleteMany({
    where: {
      instanceId,
      ...(oldCopy ? { kind: { not: WHOLE_COPY } } : {}),
    },
  });
  if (oldCopy) await listWholeCopy(tx, instanceId, oldCopy);
}

// Gives what was refused another chance.
export async function forgetRefusals(
  tx: MemoryClient,
  instanceId: string,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE composio_claw_memory_item SET "indexedAt" = 'epoch'
    WHERE "ownerId" = ${instanceId} AND "indexedAt" = "updatedAt"
  `;
}

const countsRow = z.object({
  total: z.number(),
  copied: z.number(),
  refused: z.number(),
  toRemove: z.number(),
});
export type CopyCounts = z.infer<typeof countsRow>;

export async function copyCounts(
  instanceId: string,
  client: MemoryClient = db,
): Promise<CopyCounts> {
  const [counts] = z.array(countsRow).parse(
    await client.$queryRaw`
      SELECT
        count(*)::int AS total,
        (count(*) FILTER (WHERE "indexedAt" > "updatedAt"))::int AS copied,
        (count(*) FILTER (WHERE "indexedAt" = "updatedAt"))::int AS refused,
        (
          SELECT count(*)::int FROM composio_claw_memory_index_removal
          WHERE "instanceId" = ${instanceId}
        ) AS "toRemove"
      FROM composio_claw_memory_item
      WHERE "ownerId" = ${instanceId}
    `,
  );
  return counts ?? { total: 0, copied: 0, refused: 0, toRemove: 0 };
}

// People whose copy has something left to do, in a new order each time so that
// nobody is always last. The ones with a problem are in it, to see whether it
// is over.
export async function peopleToCopyFor(limit: number): Promise<string[]> {
  const rows = z.array(z.object({ id: z.string() })).parse(
    await db.$queryRaw`
      SELECT person."id"
      FROM composio_claw_instance person
      WHERE person."hydraApiKey" IS NOT NULL
        AND person."hydraDatabase" IS NOT NULL
        AND person."memoryCopySince" IS NOT NULL
        AND (
          person."memoryIndexError" IS NOT NULL
          OR EXISTS (
            SELECT 1 FROM composio_claw_memory_index_removal r
            WHERE r."instanceId" = person."id"
          )
          OR EXISTS (
            SELECT 1 FROM composio_claw_memory_item i
            WHERE i."ownerId" = person."id" AND ${toSend("i.")}
          )
        )
      ORDER BY random()
      LIMIT ${limit}
    `,
  );
  return rows.map((row) => row.id);
}
