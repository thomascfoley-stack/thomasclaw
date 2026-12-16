-- The old memories, only for accounts whose memories never moved to HydraDB:
-- for the others the old table is a leftover, and copying it would bring back
-- what people have forgotten since. Cut to 8,000 characters like a new memory;
-- the old table keeps its rows as they are. searchText and extraWords are near
-- enough what src/server/memory/fold.ts writes: accents off, the Arabic article
-- off, Chinese, Japanese, Korean and Thai as two-character pairs, "email" for
-- "e-mail", and a mark for people called Will or Don.
WITH old AS MATERIALIZED (
    SELECT
        memory."instanceId", 'mem_' || memory."id" AS "itemId",
        memory."category", memory."createdAt",
        regexp_replace(left(regexp_replace(memory."content", '^\s+', ''), 8000), '\s+$', '') AS "text"
    FROM "composio_claw_memory" memory
    JOIN "composio_claw_instance" instance ON instance."id" = memory."instanceId"
    WHERE instance."hydraMemoryMigratedAt" IS NULL AND memory."content" ~ '\S'
    FOR KEY SHARE OF instance
), folded AS MATERIALIZED (
    SELECT
        old.*,
        CASE WHEN "text" ~ '[^\u0001-\u00bf\u2000-\u2bff]' THEN
            translate(regexp_replace(
                regexp_replace(
                    normalize(regexp_replace(
                        normalize(lower("text"), NFKD),
                        '[\u0300-\u036f\u0591-\u05c7\u064b-\u065f\u0670]', '', 'g'
                    ), NFC),
                    '[^[:alnum:]]+', ' ', 'g'
                ),
                '(^| )(?:[وبكف]?ال|لل)(?=[\u0621-\u064a]{3})', '\1', 'g'
            ), 'ةى', 'هي') || COALESCE((
                SELECT string_agg(' ' || "char" || CASE WHEN "next" ~ '[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]' THEN "next" ELSE '' END, '' ORDER BY "at")
                FROM (
                    SELECT "char", "at", lead("char") OVER (ORDER BY "at") AS "next"
                    FROM unnest(string_to_array(old."text", NULL)) WITH ORDINALITY chars("char", "at")
                ) pair
                WHERE "char" ~ '[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]'
            ), '')
        END AS "searchText",
        (
            SELECT string_agg("word", ' ')
            FROM (
                SELECT lower(regexp_replace(match[1], '[-&]', '', 'g')) AS "word"
                FROM regexp_matches("text", '[[:alnum:]]+(?:[-&][[:alnum:]]+)+', 'g') match
                UNION
                SELECT lower(match[1]) || '0'
                FROM regexp_matches("text", '\m(Will|Don|IT)\M(?![''’]t)', 'g') match
            ) extra
            WHERE char_length("word") <= 24 AND "word" ~ '[[:alpha:]]'
        ) AS "extraWords"
    FROM old
), item AS (
    INSERT INTO "composio_claw_memory_item" (
        "ownerId", "kind", "id", "instanceId", "title", "type", "bucket",
        "contentHash", "sizeBytes", "createdAt", "updatedAt"
    )
    SELECT
        "instanceId", 'memory', "itemId", "instanceId",
        rtrim(left(regexp_replace("text", '\s+', ' ', 'g'), 200)), 'memory', "category",
        encode(sha256(convert_to("text", 'UTF8')), 'hex'),
        octet_length(concat("text", "searchText", "extraWords")),
        "createdAt", "createdAt"
    FROM folded
)
INSERT INTO "composio_claw_memory_passage" ("ownerId", "kind", "itemId", "seq", "text", "searchText", "extraWords")
SELECT "instanceId", 'memory', "itemId", 0, "text", "searchText", "extraWords"
FROM folded;
