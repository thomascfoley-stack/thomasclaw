-- The words of every passage, and whose it is as one more word ("@memory
-- <owner>", which no text or question can contain or start, because of the @
-- and the space): a search reads only its owner's part of the index, however
-- much others have.
-- INDEXED_WORDS in src/server/memory/search-sql.ts has to be this expression
-- exactly. "extraWords" is what a passage is found by without saying it: its
-- document's name, "email" for "e-mail". The characters swapped for spaces are
-- the ones Postgres would otherwise read as part of an address, a path, a
-- number or a tag. fastupdate is off so that saving pays for the index, not the
-- next person who searches. The index isn't in schema.prisma, which can't
-- express it; the WHERE (always true) is there because Prisma's drift check
-- skips partial indexes, so it never proposes dropping this one.
CREATE INDEX "composio_claw_memory_passage_words_idx" ON "composio_claw_memory_passage"
    USING gin ((array_to_tsvector(ARRAY['@' || "kind" || ' ' || "ownerId"]) || to_tsvector('english'::regconfig, COALESCE("extraWords", '')) || to_tsvector('english'::regconfig, COALESCE("searchText", translate("text", '/@._-+<>&~', '          ')))))
    WITH (fastupdate = off)
    WHERE "ownerId" IS NOT NULL;
