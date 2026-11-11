-- Shared memory and delegation for agents. Two new tables, nothing changes
-- on existing ones.

-- When an agent's profile was last written and from which inputs. The
-- profile text lives only in HydraDB.
CREATE TABLE "agent_profile" (
  "id" TEXT NOT NULL,
  "instanceId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "inputsHash" TEXT NOT NULL,
  "refreshedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_profile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "agent_profile_conversationId_key"
  ON "agent_profile"("conversationId");
CREATE INDEX "agent_profile_instanceId_idx" ON "agent_profile"("instanceId");
ALTER TABLE "agent_profile"
  ADD CONSTRAINT "agent_profile_conversationId_fkey"
  FOREIGN KEY ("conversationId") REFERENCES "composio_claw_conversation"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- One agent handing work to another (delegate_to_agent).
CREATE TABLE "agent_handoff" (
  "id" TEXT NOT NULL,
  "instanceId" TEXT NOT NULL,
  "fromConversationId" TEXT NOT NULL,
  "toConversationId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "brief" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "resultSummary" TEXT,
  "error" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "reportedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "agent_handoff_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "agent_handoff_instanceId_createdAt_idx"
  ON "agent_handoff"("instanceId", "createdAt");
CREATE INDEX "agent_handoff_fromConversationId_createdAt_idx"
  ON "agent_handoff"("fromConversationId", "createdAt");
CREATE INDEX "agent_handoff_toConversationId_createdAt_idx"
  ON "agent_handoff"("toConversationId", "createdAt");
-- One open handoff per receiving agent, enforced by the database so two
-- delegating runs can't both win. Prisma can't express a partial index.
CREATE UNIQUE INDEX "agent_handoff_open_target_key"
  ON "agent_handoff"("toConversationId")
  WHERE "status" IN ('queued', 'running');
ALTER TABLE "agent_handoff"
  ADD CONSTRAINT "agent_handoff_fromConversationId_fkey"
  FOREIGN KEY ("fromConversationId") REFERENCES "composio_claw_conversation"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_handoff"
  ADD CONSTRAINT "agent_handoff_toConversationId_fkey"
  FOREIGN KEY ("toConversationId") REFERENCES "composio_claw_conversation"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
