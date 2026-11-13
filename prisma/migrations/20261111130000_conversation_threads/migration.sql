-- Threads: a conversation can hang off another conversation, optionally off
-- one of its messages.
ALTER TABLE "composio_claw_conversation"
  ADD COLUMN "threadParentId" TEXT,
  ADD COLUMN "threadRootMessageId" TEXT;

CREATE INDEX "composio_claw_conversation_threadParentId_idx"
  ON "composio_claw_conversation"("threadParentId");

ALTER TABLE "composio_claw_conversation"
  ADD CONSTRAINT "composio_claw_conversation_threadParentId_fkey"
  FOREIGN KEY ("threadParentId") REFERENCES "composio_claw_conversation"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
