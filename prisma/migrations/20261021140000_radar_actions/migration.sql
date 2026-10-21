-- AlterTable
ALTER TABLE "radar_company" ADD COLUMN     "ownerEmail" TEXT,
ADD COLUMN     "snoozedUntil" TIMESTAMP(3),
ADD COLUMN     "triageByEmail" TEXT,
ADD COLUMN     "triageStatus" TEXT,
ADD COLUMN     "triageUpdatedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "radar_action" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "personId" TEXT,
    "leadId" TEXT,
    "kind" TEXT NOT NULL,
    "riskClass" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "previewHash" TEXT,
    "summary" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "actorEmail" TEXT NOT NULL,
    "conversationId" TEXT,
    "draftedByRunId" TEXT,
    "supersedesId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "claimToken" TEXT,
    "claimedAt" TIMESTAMP(3),
    "sendingAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "externalId" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "radar_action_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "radar_action_companyId_createdAt_idx" ON "radar_action"("companyId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "radar_action_status_claimToken_idx" ON "radar_action"("status", "claimToken");

-- CreateIndex
CREATE INDEX "radar_action_actorUserId_createdAt_idx" ON "radar_action"("actorUserId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "radar_action" ADD CONSTRAINT "radar_action_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "radar_company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
