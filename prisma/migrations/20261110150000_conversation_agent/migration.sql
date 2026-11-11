-- Each chat can carry its own personality and memory bucket. NULL follows
-- the instance's defaults, which is how every existing chat keeps behaving.
-- memberIds makes a chat a group: the other chats (agents) that answer in it.
ALTER TABLE "composio_claw_conversation"
  ADD COLUMN "personalityId" TEXT,
  ADD COLUMN "memoryBucket" TEXT,
  ADD COLUMN "memberIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
