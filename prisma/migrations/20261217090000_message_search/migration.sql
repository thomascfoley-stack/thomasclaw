SET LOCAL lock_timeout = '10s';

-- The words a chat message is found by, and whose it is as one more word (an
-- id, which a search asks for exactly): only its text parts, never what a tool
-- returned. Text and questions are folded the same way as in
-- src/server/memory/fold.ts: no accents, and scripts written without spaces one
-- character at a time. Only so much of a message counts, because past 1 MB of
-- different words Postgres refuses the row, and a chat must always be saved.
CREATE FUNCTION "composio_claw_message_words"("instanceId" TEXT, "content" JSONB) RETURNS TSVECTOR
    LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
    said TEXT;
BEGIN
    IF jsonb_typeof("content") = 'array' THEN
        said := (
            SELECT string_agg(part ->> 'text', ' ')
            FROM jsonb_array_elements("content") part
            WHERE part ->> 'type' = 'text'
        );
    ELSIF jsonb_typeof("content") = 'string' THEN
        said := "content" #>> '{}';
    END IF;
    said := regexp_replace(left(COALESCE(said, ''), 100000), '[/@._+<>&~-]+', ' ', 'g');
    IF said ~ '[\u00c0-\u1fff\u2c00-\uffef]' THEN
        said := normalize(lower(said), NFKD);
        said := regexp_replace(said, '[\u0300-\u036f\u0591-\u05c7\u064b-\u065f\u0670]+', '', 'g');
        said := replace(replace(replace(replace(said, E'\u00df', 'ss'), E'\u00e6', 'ae'), E'\u0153', 'oe'), E'\u00fe', 'th');
        said := normalize(translate(said, E'\u00f8\u0111\u00f0\u0142\u0131\u0629\u0649', E'oddli\u0647\u064a'), NFC);
        said := regexp_replace(said, '(^|[^\u0600-\u06ff])(?:[\u0648\u0628\u0643\u0641]?\u0627\u0644|\u0644\u0644)(?=[\u0621-\u064a]{3})', '\1', 'g');
        said := regexp_replace(said, '([\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3005-\u3007\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff])', ' \1 ', 'g');
        said := left(said, 200000);
    END IF;
    RETURN array_to_tsvector(ARRAY["instanceId"]) || to_tsvector('english'::regconfig, said);
END
$$;

-- What a search of past chats reads instead of every message
-- (src/server/api/routers/trustclaw/agent/past-chats.ts). Building it makes new
-- messages wait, about a second per 10,000. On a table so large that it would
-- take over a minute it is left out, rather than hold up chats or the deploy:
-- past chats aren't found then until it is made by hand, the same with CREATE
-- INDEX CONCURRENTLY. Like the one for memory it isn't in schema.prisma, and the
-- WHERE keeps it out of Prisma's drift check.
SET LOCAL statement_timeout = '60s';
DO $$
BEGIN
    CREATE INDEX "composio_claw_message_words_idx" ON "composio_claw_message"
        USING gin ("composio_claw_message_words"("instanceId", "content"))
        WITH (fastupdate = off)
        WHERE "messageType" = 'regular' AND NOT "memoryOff";
EXCEPTION WHEN query_canceled THEN
    RAISE WARNING 'composio_claw_message_words_idx took over a minute and was left out. Past chats are not found until it is created by hand.';
END
$$;
