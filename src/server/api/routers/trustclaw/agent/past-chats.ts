import moment from "moment-timezone";
import { z } from "zod";
import { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { excerpt, foldForSearch } from "~/server/memory";
import { memoryOptOut } from "./memory-opt-out";

// Finding what was said in a person's earlier chats, in the messages
// themselves: nothing is copied for it. Their own, in chats that still exist,
// the text only. Never what was said in incognito or with memory turned off.

export type PastTurn = {
  // The reply's message id, or the question's when there was no reply.
  id: string;
  title: string;
  text: string;
  at: Date;
  conversationId: string;
  // 0 to 1, on the scale of a memory search with the same words.
  relevance: number;
};

const MAX_WORDS = 30;
// A word that is nowhere is looked up as the start of one, from this length.
const MIN_START_CHARS = 4;
const START_WEIGHT = 0.5;
// Messages that are read for ranking.
const CANDIDATES = 60;
const MAX_PER_CHAT = 3;
// As in src/server/memory/search-sql.ts.
const ONE_MENTION = 0.0607927;
const ASKED_CHARS = 500;
const ANSWERED_CHARS = 1_300;
const MAX_TITLE_CHARS = 80;
// Without the index a search reads every message: better no answer than that.
// Less than the 5 seconds Prisma gives a transaction.
const TIMEOUT_MS = 4_000;

// Written without spaces, so its characters are indexed one by one.
const UNSPACED =
  "[\\u0e00-\\u0eff\\u1000-\\u109f\\u1780-\\u17ff\\u3005-\\u3007\\u3040-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff]";

// Has to be the expression of composio_claw_message_words_idx (migration
// 20261217090000_message_search), as does SEARCHABLE.
const words = (message: string) =>
  Prisma.raw(
    `composio_claw_message_words(${message}."instanceId", ${message}."content")`,
  );
const SEARCHABLE = Prisma.sql`m."messageType" = 'regular' AND NOT m."memoryOff"`;

const said = (message: string) =>
  Prisma.raw(`CASE jsonb_typeof(${message}."content")
    WHEN 'string' THEN ${message}."content" #>> '{}'
    WHEN 'array' THEN (
      SELECT string_agg(part ->> 'text', E'\\n\\n')
      FROM jsonb_array_elements(${message}."content") part
      WHERE part ->> 'type' = 'text'
    )
  END`);

type Search = {
  instanceId: string;
  // Folded.
  question: string;
  // The part of a chat the agent has in front of it already.
  seen?: { conversationId: string; since: Date };
  limit: number;
};

// As the memory search (search-sql.ts): which messages hold which word comes
// from the index, where a rare word weighs more, and only the best of them are
// read. What is ranked and returned is the turn: the question and its reply.
function searchSql({ instanceId, question, seen, limit }: Search): Prisma.Sql {
  const owner = `'${instanceId.replace(/['\\]/g, "$&$&")}'`;
  const messagesWith = (terms: string) => Prisma.sql`
    SELECT word.n, m."id"
    FROM ${Prisma.raw(terms)} word
    JOIN composio_claw_message m
      ON ${words("m")} @@ (${owner}::tsquery && word.term) AND ${SEARCHABLE}
    WHERE m."instanceId" || '' = ${instanceId}
  `;
  const unseen = seen
    ? Prisma.sql`NOT (m."conversationId" = ${seen.conversationId} AND m."createdAt" >= ${seen.since})`
    : Prisma.sql`TRUE`;
  return Prisma.sql`
    WITH whole AS MATERIALIZED (
      SELECT * FROM (
        SELECT
          lexeme, row_number() OVER (ORDER BY positions[1]) AS n,
          CASE WHEN lexeme ~ ${UNSPACED}
            THEN phraseto_tsquery('english'::regconfig, regexp_replace(lexeme, '(.)', '\\1 ', 'g'))
            ELSE quote_literal(lexeme)::tsquery
          END AS term
        FROM unnest(to_tsvector('english'::regconfig, ${question}))
      ) asked
      WHERE numnode(term) > 0
      ORDER BY n
      LIMIT ${MAX_WORDS}
    ), exact AS MATERIALIZED (${messagesWith("whole")}
    ), start AS MATERIALIZED (
      SELECT n, (quote_literal(rtrim(lexeme, 'i')) || ':*')::tsquery AS term
      FROM whole
      WHERE char_length(lexeme) >= ${MIN_START_CHARS}
        AND n NOT IN (SELECT n FROM exact)
    ), found AS MATERIALIZED (
      SELECT * FROM exact UNION ALL (${messagesWith("start")})
    ), total AS MATERIALIZED (
      SELECT count(*)::float8 AS messages
      FROM composio_claw_message WHERE "instanceId" = ${instanceId}
    ), weight AS MATERIALIZED (
      SELECT
        n, COALESCE(start.term, whole.term) AS term,
        CASE WHEN start.n IS NULL THEN 1 ELSE ${START_WEIGHT}::float8 END
          * ln(1 + total.messages / held.messages) / ln(1 + total.messages) AS weight
      FROM (SELECT n, count(*) AS messages FROM found GROUP BY n) held
      JOIN whole USING (n)
      LEFT JOIN start USING (n)
      CROSS JOIN total
    ), best AS MATERIALIZED (
      SELECT m."id", m."conversationId", m."role", m."createdAt", c."title"
      FROM (
        SELECT found."id", sum(weight.weight) AS score
        FROM found JOIN weight USING (n)
        GROUP BY found."id"
      ) scored
      JOIN composio_claw_message m ON m."id" = scored."id"
      JOIN composio_claw_conversation c
        ON c."id" = m."conversationId" AND c."deletedAt" IS NULL
      LEFT JOIN composio_claw_conversation parent ON parent."id" = c."threadParentId"
      WHERE parent."deletedAt" IS NULL AND ${unseen}
      ORDER BY scored.score DESC, m."createdAt" DESC
      LIMIT ${CANDIDATES}
    ), turn AS MATERIALIZED (
      SELECT DISTINCT
        best."conversationId", best."title",
        CASE best."role" WHEN 'user' THEN best."id" ELSE question."id" END AS asked,
        CASE best."role" WHEN 'user' THEN reply."id" ELSE best."id" END AS answered
      FROM best
      LEFT JOIN LATERAL (
        SELECT m."id" FROM composio_claw_message m
        WHERE best."role" <> 'user' AND m."conversationId" = best."conversationId"
          AND m."role" = 'user' AND m."createdAt" <= best."createdAt" AND ${SEARCHABLE}
        ORDER BY m."createdAt" DESC LIMIT 1
      ) question ON TRUE
      LEFT JOIN LATERAL (
        SELECT CASE next."role" WHEN 'assistant' THEN next."id" END AS "id"
        FROM (
          SELECT m."id", m."role" FROM composio_claw_message m
          WHERE best."role" = 'user' AND m."conversationId" = best."conversationId"
            AND m."createdAt" > best."createdAt" AND ${SEARCHABLE}
          ORDER BY m."createdAt" LIMIT 1
        ) next
      ) reply ON TRUE
    ), ranked AS (
      SELECT
        turn.*,
        (
          SELECT sum(weight.weight * LEAST(1,
            ts_rank(said.words, weight.term) / ${ONE_MENTION}::float8
              / (1 + ln(GREATEST(1, length(said.words))) / 4)
          ))
          FROM weight
        ) / (SELECT count(*) FROM whole) AS relevance
      FROM turn
      LEFT JOIN composio_claw_message a ON a."id" = turn.asked
      LEFT JOIN composio_claw_message b ON b."id" = turn.answered
      CROSS JOIN LATERAL (
        SELECT COALESCE(${words("a")}, ''::tsvector)
          || COALESCE(${words("b")}, ''::tsvector) AS words
        OFFSET 0
      ) said
    ), hit AS (
      SELECT * FROM (
        SELECT ranked.*, row_number() OVER (
          PARTITION BY "conversationId" ORDER BY relevance DESC, answered, asked
        ) AS place
        FROM ranked
      ) placed
      WHERE place <= ${MAX_PER_CHAT}
      ORDER BY relevance DESC
      LIMIT ${limit}
    )
    SELECT
      COALESCE(b."id", a."id") AS "id", hit."conversationId", hit."title",
      COALESCE(a."createdAt", b."createdAt") AS "at", hit.relevance,
      COALESCE(${said("a")}, '') AS asked, COALESCE(${said("b")}, '') AS answered
    FROM hit
    LEFT JOIN composio_claw_message a ON a."id" = hit.asked
    LEFT JOIN composio_claw_message b ON b."id" = hit.answered
    ORDER BY hit.relevance DESC, "at" DESC
  `;
}

const row = z.object({
  id: z.string(),
  conversationId: z.string(),
  title: z.string(),
  at: z.date(),
  relevance: z.number(),
  asked: z.string(),
  answered: z.string(),
});

export async function searchPastChats(
  instanceId: string,
  options: { query: string; seen?: Search["seen"]; limit: number },
): Promise<PastTurn[]> {
  const question = foldForSearch(options.query);
  if (!question) return [];
  const [, found] = await db.$transaction([
    db.$executeRaw`SELECT set_config('statement_timeout', ${String(TIMEOUT_MS)}, true)`,
    db.$queryRaw(
      searchSql({
        instanceId,
        question,
        seen: options.seen,
        // Some are dropped below.
        limit: options.limit * 2,
      }),
    ),
  ]);
  return z
    .array(row)
    .parse(found)
    // Messages from before they were marked memoryOff.
    .filter(({ asked }) => !memoryOptOut(asked))
    .slice(0, options.limit)
    .map(({ asked, answered, title, at, ...turn }) => {
      const question = asked.replace(/<\/?scheduled-task>/g, "").trim();
      // Older chats can be named after a message that asked not to be kept.
      const name =
        (!memoryOptOut(title) && title.trim().slice(0, MAX_TITLE_CHARS)) ||
        "Chat";
      const part = (text: string, max: number) =>
        excerpt(text, options.query, max);
      return {
        ...turn,
        at,
        title: `${name} (${moment.utc(at).format("YYYY-MM-DD HH:mm")} UTC)`,
        text: [
          ...(question ? [`User: ${part(question, ASKED_CHARS)}`] : []),
          ...(answered ? [`Assistant: ${part(answered, ANSWERED_CHARS)}`] : []),
        ].join("\n\n"),
      };
    });
}
