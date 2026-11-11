-- Deleting an agent is soft: deletedAt hides it everywhere and stops it
-- running, deletedJobIds remembers which of its jobs the delete paused so a
-- restore turns back on exactly those. Existing rows are untouched (NULL,
-- empty), so every chat and agent keeps behaving as before.
ALTER TABLE "composio_claw_conversation"
  ADD COLUMN "deletedAt" TIMESTAMP(3),
  ADD COLUMN "deletedJobIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
CREATE INDEX "composio_claw_conversation_deletedAt_idx"
  ON "composio_claw_conversation"("deletedAt");

-- Automatic retries spent on an agent job's current failure. 0 for every
-- existing job, which is "no retry in progress".
ALTER TABLE "composio_claw_cron_job"
  ADD COLUMN "retryAttempt" INTEGER NOT NULL DEFAULT 0;
