-- Chats become named agents: identity and standing instructions live on the
-- conversation. Existing rows are untouched (isAgent/isQuick false), which is
-- what puts them under History.
ALTER TABLE "composio_claw_conversation"
  ADD COLUMN "isAgent" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "isQuick" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "agentRole" TEXT,
  ADD COLUMN "agentColor" TEXT,
  ADD COLUMN "agentShape" TEXT,
  ADD COLUMN "agentInstructions" TEXT;

-- A scheduled job can belong to an agent: it then runs in that agent's
-- thread instead of the shared "Scheduled tasks" one. NULL keeps today's
-- behaviour for every existing job.
ALTER TABLE "composio_claw_cron_job" ADD COLUMN "conversationId" TEXT;
CREATE INDEX "composio_claw_cron_job_conversationId_idx"
  ON "composio_claw_cron_job"("conversationId");

-- What an agent raised for the user: the "Needs you" inbox.
CREATE TABLE "agent_flag" (
  "id" TEXT NOT NULL,
  "instanceId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "detail" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  CONSTRAINT "agent_flag_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "agent_flag_instanceId_resolvedAt_idx"
  ON "agent_flag"("instanceId", "resolvedAt");
CREATE INDEX "agent_flag_conversationId_idx" ON "agent_flag"("conversationId");
ALTER TABLE "agent_flag"
  ADD CONSTRAINT "agent_flag_conversationId_fkey"
  FOREIGN KEY ("conversationId") REFERENCES "composio_claw_conversation"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
