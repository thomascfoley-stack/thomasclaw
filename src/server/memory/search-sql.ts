import { Prisma } from "~/generated/prisma/client";

// The words of a passage `p`, and what else it is found by (extraWordsFor).
const PASSAGE_WORDS = Prisma.sql`to_tsvector('english'::regconfig, COALESCE(p."searchText", translate(p."text", '/@._-+<>&~', '          ')))`;
const EXTRA_WORDS = Prisma.sql`to_tsvector('english'::regconfig, COALESCE(p."extraWords", ''))`;

// Has to be the expression of the index composio_claw_memory_passage_words_idx
// to the letter (migration 20261216090300_builtin_memory_words), or every
// search reads every passage.
const INDEXED_WORDS = Prisma.sql`(array_to_tsvector(ARRAY['@' || p."kind" || ' ' || p."ownerId"]) || ${EXTRA_WORDS} || ${PASSAGE_WORDS})`;

// The word in the index that says whose a passage is, for either kind. No word
// of a question is the start of it, because of the @.
function scopeOf(ownerId: string): string {
  return ["memory", "document"]
    .map((kind) => `'${`@${kind} ${ownerId}`.replace(/['\\]/g, "$&$&")}'`)
    .join(" | ");
}

// Words of a question that are looked up, half of them from either end: that
// is where its point is when something long was pasted into it. The ones
// closest to an end count in full.
const MAX_WORDS = 40;
const FULL_WORDS = 12;
// Passages of one item that can be candidates, so that a long document can't
// take every place.
const MAX_PER_ITEM = 4;
// A word that is nowhere is looked up as the start of one, from this length.
const MIN_START_CHARS = 4;
// What the start of a word is worth next to the word itself.
const START_WEIGHT = 0.5;
// The first script written without spaces (Thai). One character of those can
// be a word, and it is found at the start of a pair; a single letter of any
// other alphabet but ours (Russian "я", "в") is grammar.
const FIRST_UNSPACED = 0x0e00;

// ts_rank of a word that is mentioned once, so that a relevance of 1 is a text
// that is the question and nothing else.
const ONE_MENTION = 0.0607927;
// What a word is worth that a passage is found by without saying it.
const EXTRA_WORTH = 0.5;

export type SearchParams = {
  ownerId: string;
  kinds: string[];
  // Already folded (foldQuestion).
  query: string;
  // More conditions on the item `i`.
  filter: Prisma.Sql;
  // How many passages are ranked.
  candidates: number;
  // How many of an item's best passages make up its text.
  passages: number;
  limit: number;
};

// In three steps, because ranking reads the text and the index doesn't have to:
// 1. `found`: which passages hold which word, from the index. A rare word
//    weighs more than one that is everywhere.
// 2. `best`: the passages with the most weight; when they tie the shortest
//    items, which say little else, and then the newest. Of memories with the
//    same text, only the newest.
// 3. `ranked`: word by word over only those, with how much of the passage the
//    word is. A long text loses a little, but not to a short one with fewer of
//    the words.
// The relevance is between 0 and 1. Words are weighed over everything the owner
// has, whatever the kind or filter, so lists from several searches with one
// question can be merged by it.
//
// Two joins are written so that Postgres can't pick the slow way when it has no
// statistics yet, which took seconds: `exact` compares the owner as an
// expression, or it reads all of the owner's passages instead of the index, and
// `candidate` finds each passage's item by sorting both lists together, or it
// looks the items up one by one along the wrong index.
export function searchSql(params: SearchParams): Prisma.Sql {
  const { ownerId, kinds } = params;
  const passagesWith = (words: string) => Prisma.sql`
    SELECT word.n, p."kind", p."itemId", p."seq"
    FROM ${Prisma.raw(words)} word
    JOIN composio_claw_memory_passage p
      ON ${INDEXED_WORDS} @@ (${scopeOf(ownerId)}::tsquery && word.term)
    WHERE p."ownerId" || '' = ${ownerId}
  `;
  return Prisma.sql`
    WITH asked AS MATERIALIZED (
      SELECT
        lexeme, row_number() OVER (ORDER BY LEAST(first, words - last), first) AS n
      FROM (
        SELECT
          lexeme, positions[1] AS first,
          positions[cardinality(positions)] AS last,
          1 + max(positions[cardinality(positions)]) OVER () AS words
        FROM unnest(to_tsvector('english'::regconfig, ${params.query}))
      ) placed
      WHERE char_length(lexeme) > 1 OR ascii(lexeme) < 128
        OR ascii(lexeme) >= ${FIRST_UNSPACED}
      ORDER BY n
      LIMIT ${MAX_WORDS}
    ), whole AS MATERIALIZED (
      SELECT n, (quote_literal(lexeme) || CASE
        WHEN char_length(lexeme) = 1 AND ascii(lexeme) > 127 THEN ':*' ELSE ''
      END)::tsquery AS term
      FROM asked
    ), exact AS MATERIALIZED (${passagesWith("whole")}
    ), start AS MATERIALIZED (
      SELECT n, (quote_literal(rtrim(lexeme, 'i')) || ':*')::tsquery AS term
      FROM asked
      WHERE char_length(lexeme) >= ${MIN_START_CHARS}
        AND n NOT IN (SELECT n FROM exact)
    ), found AS MATERIALIZED (
      SELECT * FROM exact UNION ALL (${passagesWith("start")})
    ), word AS MATERIALIZED (
      SELECT
        n, COALESCE(start.term, whole.term) AS term,
        LEAST(1, ${FULL_WORDS}::float8 / n) AS share,
        CASE WHEN start.n IS NULL THEN 1 ELSE ${START_WEIGHT}::float8 END AS worth
      FROM whole LEFT JOIN start USING (n)
    ), total AS MATERIALIZED (
      SELECT count(*)::float8 AS passages
      FROM composio_claw_memory_passage WHERE "ownerId" = ${ownerId}
    ), weight AS MATERIALIZED (
      SELECT
        n, word.term, word.share * word.worth * ln(1 + total.passages / held.passages)
          / ln(1 + total.passages) AS weight
      FROM (SELECT n, count(*) AS passages FROM found GROUP BY n) held
      JOIN word USING (n)
      CROSS JOIN total
    ), scored AS MATERIALIZED (
      SELECT found."kind", found."itemId", found."seq", sum(weight.weight) AS score
      FROM found JOIN weight USING (n)
      GROUP BY found."kind", found."itemId", found."seq"
    ), candidate AS (
      SELECT
        *,
        row_number() OVER (
          PARTITION BY "kind", "itemId" ORDER BY score DESC, "seq"
        ) AS place,
        row_number() OVER (
          PARTITION BY "kind", "contentHash", "seq"
          ORDER BY "createdAt" DESC, "itemId"
        ) AS copy
      FROM (
        SELECT
          "kind", "itemId", "seq", score,
          max("createdAt") OVER item AS "createdAt",
          max("sizeBytes") OVER item AS "sizeBytes",
          max("contentHash") OVER item AS "contentHash"
        FROM (
          SELECT
            "kind", "itemId", "seq", score, NULL::timestamp AS "createdAt",
            NULL::integer AS "sizeBytes", NULL::text AS "contentHash"
          FROM scored
          UNION ALL
          SELECT
            i."kind", i."id", NULL, NULL, i."createdAt", i."sizeBytes", i."contentHash"
          FROM composio_claw_memory_item i
          WHERE i."ownerId" = ${ownerId} AND i."kind" = ANY(${kinds}::text[])
            AND ${params.filter}
        ) passage_or_item
        WINDOW item AS (PARTITION BY "kind", "itemId")
      ) dated
      WHERE score IS NOT NULL AND "createdAt" IS NOT NULL
    ), best AS MATERIALIZED (
      SELECT "kind", "itemId", "seq", "createdAt"
      FROM candidate
      WHERE place <= ${Math.max(MAX_PER_ITEM, params.passages)}
        AND (copy = 1 OR "kind" = 'document')
      ORDER BY score DESC, "sizeBytes", "createdAt" DESC
      LIMIT ${params.candidates}
    ), ranked AS (
      SELECT
        best.*, p."text",
        (
          SELECT sum(weight.weight * LEAST(1, GREATEST(
            ts_rank(words.said, weight.term) / ${ONE_MENTION}::float8
              / (1 + ln(GREATEST(1, length(words.said))) / 4),
            CASE WHEN words.extra @@ weight.term THEN ${EXTRA_WORTH}::float8 ELSE 0 END
          )))
          FROM weight
        ) / (SELECT sum(share) FROM word) AS relevance
      FROM best
      JOIN composio_claw_memory_passage p
        ON p."ownerId" = ${ownerId} AND p."kind" = best."kind"
        AND p."itemId" = best."itemId" AND p."seq" = best."seq"
      CROSS JOIN LATERAL (
        SELECT ${PASSAGE_WORDS} AS said, ${EXTRA_WORDS} AS extra OFFSET 0
      ) words
    ), hit AS MATERIALIZED (
      SELECT
        "kind", "itemId", "createdAt", max(relevance) AS relevance,
        string_agg(btrim("text", E' \\n\\r\\t'), E'\\n\\n' ORDER BY place)
          FILTER (WHERE place <= ${params.passages}) AS "text"
      FROM (
        SELECT ranked.*, row_number() OVER (
          PARTITION BY "kind", "itemId" ORDER BY relevance DESC, "seq"
        ) AS place
        FROM ranked
      ) placed
      GROUP BY "kind", "itemId", "createdAt"
      ORDER BY relevance DESC, "createdAt" DESC, "itemId"
      LIMIT ${params.limit}
    )
    SELECT
      i."id", i."kind", i."title", i."type", i."url", i."bucket", i."metadata",
      i."conversationId", i."createdAt", i."updatedAt", hit."text", hit.relevance
    FROM hit
    JOIN composio_claw_memory_item i
      ON i."ownerId" = ${ownerId} AND i."kind" = hit."kind" AND i."id" = hit."itemId"
    ORDER BY hit.relevance DESC, i."createdAt" DESC, i."id"
  `;
}
