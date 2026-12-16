import { z } from "zod";
import { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { Buckets } from "./buckets";
import { foldQuestion } from "./fold";
import {
  hitRow,
  type ItemKind,
  type MemoryItemInfo,
  type MemoryMetadata,
  sameAs,
} from "./items";
import { mergeOwnMatches } from "./own-index/merge";
import { ownMatches } from "./own-index/search";
import { ownerColumns, type MemoryClient, type MemoryOwner } from "./owner";
import { searchSql } from "./search-sql";

// Memories with the same text come back once, as the newest of them.
export type MemoryHit = MemoryItemInfo & {
  // A memory in full; of a document, its best passages, the best one first.
  text: string;
  // 0 to 1, comparable between searches with the same question. 0 for an item
  // that only fills the list up.
  relevance: number;
};

export type SearchOptions = {
  query: string;
  // Both when left out, or memories when `buckets` is given.
  kind?: ItemKind;
  // Document types, e.g. ["file", "webpage"].
  types?: string[];
  // General also has the memories whose bucket is gone.
  buckets?: string[];
  // Items that have all of these tags.
  metadata?: MemoryMetadata;
  limit: number;
  // How many of a document's best passages to return as its text. The default is
  // 1, about 1,500 characters; an agent that has to answer from it wants 3.
  passages?: number;
  // Top the list up with the newest items when fewer match.
  fill?: "recent";
};

// A question's point is at its start or its end; what is between is often
// something pasted.
const QUERY_END_CHARS = 600;
function pointOf(query: string): string {
  if (query.length <= 2 * QUERY_END_CHARS) return query;
  return `${query.slice(0, QUERY_END_CHARS)} ${query.slice(-QUERY_END_CHARS)}`;
}
export const questionFrom = (query: string) => foldQuestion(pointOf(query));

const CANDIDATES = 150;

export async function searchItems(
  owner: MemoryOwner,
  options: SearchOptions,
  client: MemoryClient = db,
): Promise<MemoryHit[]> {
  const columns = ownerColumns(owner);
  const limit = Math.floor(options.limit);
  if (limit < 1) return [];
  const kinds: ItemKind[] = options.kind
    ? [options.kind]
    : options.buckets
      ? ["memory"]
      : ["memory", "document"];
  const buckets = await Buckets.of(client, columns);
  const filter = Prisma.join(
    [
      ...(options.types
        ? [Prisma.sql`i."type" = ANY(${options.types}::text[])`]
        : []),
      ...(options.buckets ? [buckets.sql(options.buckets)] : []),
      ...(options.metadata
        ? [
            Prisma.sql`i."metadata" @> ${JSON.stringify(options.metadata)}::jsonb`,
          ]
        : []),
      Prisma.sql`TRUE`,
    ],
    " AND ",
  );

  const query = questionFrom(options.query);
  const passages = Math.max(1, options.passages ?? 1);
  const [found, theirs] = query
    ? await Promise.all([
        client.$queryRaw(
          searchSql({
            ownerId: columns.ownerId,
            kinds,
            query,
            filter,
            candidates: Math.max(CANDIDATES, limit * 2),
            passages,
            limit,
          }),
        ),
        // A transaction doesn't wait for somebody else's server.
        client === db
          ? ownMatches(owner, { query: pointOf(options.query), kinds, limit })
          : null,
      ])
    : [[], null];
  let rows = z.array(hitRow).parse(found);
  if (theirs) {
    const scope = { ownerId: columns.ownerId, filter, passages, limit };
    rows = await mergeOwnMatches(rows, theirs, scope);
  }

  if (options.fill === "recent" && rows.length < limit) {
    // Each once, also when the same memory was saved under several ids.
    const seen = new Set(rows.map(sameAs));
    const recent = z.array(hitRow).parse(
      await client.$queryRaw`
        SELECT
          i."id", i."kind", i."title", i."type", i."url", i."bucket", i."metadata",
          i."conversationId", i."createdAt", i."updatedAt", p."text", 0 AS relevance
        FROM composio_claw_memory_item i
        JOIN composio_claw_memory_passage p
          ON p."ownerId" = i."ownerId" AND p."kind" = i."kind"
          AND p."itemId" = i."id" AND p."seq" = 0
        WHERE i."ownerId" = ${columns.ownerId} AND i."kind" = ANY(${kinds}::text[])
          AND ${filter}
        ORDER BY i."createdAt" DESC, i."id"
        LIMIT ${limit * 2}
      `,
    );
    for (const row of recent) {
      if (!seen.has(sameAs(row))) rows.push(row);
      seen.add(sameAs(row));
    }
  }

  return rows.slice(0, limit).map(({ createdAt, bucket, ...row }) => ({
    ...row,
    bucket: row.kind === "memory" ? buckets.shown(bucket) : null,
    at: createdAt,
  }));
}
