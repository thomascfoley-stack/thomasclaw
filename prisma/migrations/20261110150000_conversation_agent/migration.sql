-- Each chat can carry its own personality and memory bucket. NULL follows
-- the instance's defaults, which is how every existing chat keeps behaving.
ALTER TABLE "composio_claw_conversation"
  ADD COLUMN "personalityId" TEXT,
  ADD COLUMN "memoryBucket" TEXT;
