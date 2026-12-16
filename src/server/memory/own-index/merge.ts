import { z } from "zod";
import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { foldForSearch } from "../fold";
import { type HitRow, hitRow, sameAs } from "../items";
import type { OwnMatch } from "./search";

type Scope = {
  ownerId: string;
  // The conditions of the search on the item `i`.
  filter: Prisma.Sql;
  passages: number;
  limit: number;
};

// The items that still exist for this owner and fit the search, in the order
// their HydraDB has them. Nothing it says about them is used.
async function existing(
  matches: OwnMatch[],
  { ownerId, filter }: Scope,
): Promise<HitRow[]> {
  const ids = matches.map((match) => match.id);
  const kinds = matches.map((match) => match.kind);
  return z.array(hitRow).parse(
    await db.$queryRaw`
      SELECT
        i."id", i."kind", i."title", i."type", i."url", i."bucket", i."metadata",
        i."conversationId", i."createdAt", i."updatedAt", p."text", 0 AS relevance
      FROM unnest(${ids}::text[], ${kinds}::text[])
        WITH ORDINALITY match("id", "kind", place)
      JOIN composio_claw_memory_item i
        ON i."ownerId" = ${ownerId} AND i."kind" = match."kind"
        AND i."id" = match."id"
      JOIN composio_claw_memory_passage p
        ON p."ownerId" = i."ownerId" AND p."kind" = i."kind"
        AND p."itemId" = i."id" AND p."seq" = 0
      WHERE ${filter}
      ORDER BY match.place
    `,
  );
}

const placeRow = z.object({
  itemId: z.string(),
  seq: z.number(),
  text: z.string(),
});
const PIECE_CHARS = 4_000;

// Gives documents that only their HydraDB found the passages of ours with the
// most words of the pieces it found, instead of just their beginning.
async function showWhereItMatched(
  rows: HitRow[],
  matches: OwnMatch[],
  { ownerId, passages }: Scope,
): Promise<HitRow[]> {
  const wanted = new Set(
    rows.filter((row) => row.kind === "document").map((row) => row.id),
  );
  const pieces = matches
    .filter((match) => match.kind === "document" && wanted.has(match.id))
    .flatMap(({ id, pieces }) =>
      pieces.slice(0, passages).map((text) => ({
        id,
        text: foldForSearch(text).slice(0, PIECE_CHARS),
      })),
    );
  if (pieces.length === 0) return rows;
  const places = z.array(placeRow).parse(
    await db.$queryRaw`
      WITH piece AS MATERIALIZED (
        SELECT n, "itemId", (
          SELECT string_agg(quote_literal(lexeme), ' | ')
          FROM unnest(to_tsvector('english', said))
        )::tsquery AS words
        FROM unnest(
          ${pieces.map((piece) => piece.id)}::text[],
          ${pieces.map((piece) => piece.text)}::text[]
        ) WITH ORDINALITY piece("itemId", said, n)
      ),
      passage AS MATERIALIZED (
        SELECT
          "itemId", "seq", "text",
          to_tsvector('english', COALESCE("searchText", "text")) AS words
        FROM composio_claw_memory_passage
        WHERE "ownerId" = ${ownerId} AND "kind" = 'document'
          AND "itemId" = ANY(${[...wanted]}::text[])
      )
      SELECT DISTINCT ON (piece.n) p."itemId", p."seq", p."text"
      FROM piece
      JOIN passage p ON p."itemId" = piece."itemId"
      ORDER BY piece.n, COALESCE(ts_rank(p.words, piece.words), 0) DESC, p."seq"
    `,
  );
  const texts = new Map<string, Map<number, string>>();
  for (const { itemId, seq, text } of places) {
    const of = texts.get(itemId) ?? new Map<number, string>();
    texts.set(itemId, of.set(seq, text.trim()));
  }
  return rows.map((row) => {
    const found = row.kind === "document" && texts.get(row.id);
    return found ? { ...row, text: [...found.values()].join("\n\n") } : row;
  });
}

// How much the first places of a list are worth more than the next.
const K = 10;

// One list out of what was found here and what their own HydraDB found, by the
// place each item has in them, because the two don't measure alike. Being in
// both counts for more than being the first of one.
export async function mergeOwnMatches(
  found: HitRow[],
  lists: OwnMatch[][],
  scope: Scope,
): Promise<HitRow[]> {
  const matches = lists.flat();
  const theirs = matches.length > 0 ? await existing(matches, scope) : [];
  const rows = new Map<string, HitRow>();
  const scores = new Map<string, number>();
  const add = (list: HitRow[]) => {
    const keys = [...new Set(list.map(sameAs))];
    keys.forEach((key, place) => {
      scores.set(key, (scores.get(key) ?? 0) + 1 / (K + place));
    });
    // Of memories with the same text the newest, as the search here does.
    for (const row of list) {
      const other = rows.get(sameAs(row));
      if (
        !other ||
        (row.kind === "memory" && other.createdAt < row.createdAt)
      ) {
        rows.set(sameAs(row), row);
      }
    }
  };
  add(found);
  for (const kind of ["memory", "document"] as const) {
    add(theirs.filter((row) => row.kind === kind));
  }

  const merged = [...rows.entries()]
    .map(([key, row]) => ({
      ...row,
      // 1 for the first of both lists. The root keeps the first ten of either
      // above half of that, which is where some callers stop.
      relevance: Math.sqrt(((scores.get(key) ?? 0) * K) / 2),
    }))
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, scope.limit);
  const here = new Set(found.map(sameAs));
  const shown = await showWhereItMatched(
    merged.filter((row) => !here.has(sameAs(row))),
    matches,
    scope,
  );
  const better = new Map(shown.map((row) => [sameAs(row), row]));
  return merged.map((row) => better.get(sameAs(row)) ?? row);
}
