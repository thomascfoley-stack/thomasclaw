-- AlterTable
ALTER TABLE "composio_claw_instance" ADD COLUMN     "agentReviewEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "standupConversationId" TEXT,
ADD COLUMN     "standupEnabled" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "composio_claw_message" ADD COLUMN     "regenerated" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "agent_scorecard" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "weekKey" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "stats" JSONB NOT NULL,
    "score" INTEGER,
    "review" JSONB,
    "reviewError" TEXT,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_scorecard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_instruction_proposal" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "weekKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "before" TEXT,
    "after" TEXT,
    "reason" TEXT NOT NULL,
    "evidence" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "agent_instruction_proposal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_scorecard_instanceId_weekKey_idx" ON "agent_scorecard"("instanceId", "weekKey");

-- CreateIndex
CREATE UNIQUE INDEX "agent_scorecard_conversationId_weekKey_key" ON "agent_scorecard"("conversationId", "weekKey");

-- CreateIndex
CREATE INDEX "agent_instruction_proposal_conversationId_status_idx" ON "agent_instruction_proposal"("conversationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "agent_instruction_proposal_conversationId_fingerprint_key" ON "agent_instruction_proposal"("conversationId", "fingerprint");

-- AddForeignKey
ALTER TABLE "agent_scorecard" ADD CONSTRAINT "agent_scorecard_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "composio_claw_conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_instruction_proposal" ADD CONSTRAINT "agent_instruction_proposal_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "composio_claw_conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

