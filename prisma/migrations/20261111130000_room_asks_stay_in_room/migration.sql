-- What members say in a room stays in the room. ask_agent used to store each
-- room ask, and the member's answer, as ordinary rows in the member's own
-- thread, so the room's conversation also showed up in the private chat with
-- that agent. New room asks are stored hidden (consult.hidden); this hides
-- the ones already there. Data only: no table or column changes.
--
-- A room ask is a user row in a member's thread that opens with the room's
-- name, as wrapAgentMessage wrote it; its answer is the next row in that
-- thread. Asks from one agent to another are left as they are.
WITH asks AS (
  SELECT DISTINCT m."id", m."conversationId", m."createdAt"
  FROM "composio_claw_message" m
  JOIN "composio_claw_conversation" room
    ON room."instanceId" = m."instanceId"
   AND cardinality(room."memberIds") > 0
   AND m."conversationId" = ANY (room."memberIds")
  WHERE m."role" = 'user'
    AND m."messageType" = 'regular'
    AND jsonb_typeof(m."content") = 'array'
    AND starts_with(
      m."content" -> 0 ->> 'text',
      '<agent-message from="'
        || coalesce(
          nullif(
            left(btrim(regexp_replace(room."title", '["<>\n]', ' ', 'g'), E' \t\r\n'), 120),
            ''
          ),
          'Agent'
        )
        || '">'
    )
),
replies AS (
  SELECT reply."id"
  FROM asks
  CROSS JOIN LATERAL (
    SELECT next."id", next."role"
    FROM "composio_claw_message" next
    WHERE next."conversationId" = asks."conversationId"
      AND next."createdAt" > asks."createdAt"
      AND next."messageType" = 'regular'
    ORDER BY next."createdAt" ASC
    LIMIT 1
  ) reply
  WHERE reply."role" = 'assistant'
)
UPDATE "composio_claw_message"
SET "messageType" = 'hidden'
WHERE "id" IN (SELECT "id" FROM asks UNION SELECT "id" FROM replies);
