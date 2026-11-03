-- CreateTable
CREATE TABLE "sdr_settings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "monacoApiKey" TEXT,
    "monacoKeySetAt" TIMESTAMP(3),
    "monacoMcpUrl" TEXT NOT NULL DEFAULT 'https://mcp.monaco.com',
    "monacoUserId" TEXT NOT NULL DEFAULT '01a07e48-13a5-7b86-96d7-a34da1ff1ff6',
    "linearApiKey" TEXT,
    "linearKeySetAt" TIMESTAMP(3),
    "linearProjectId" TEXT NOT NULL DEFAULT '89d4f3eb-407d-4a48-a9a9-1f08727adad1',
    "linearAssigneeEmail" TEXT NOT NULL DEFAULT 'thomas@hydradb.com',
    "emailCampaignId" TEXT NOT NULL DEFAULT '01a19d93-cc30-7349-9afe-7f278f1a7f8c',
    "emailTemplateId" TEXT NOT NULL DEFAULT '01a19d93-9430-791e-b90d-24c8dd8b24c8',
    "linkedinCampaignId" TEXT NOT NULL DEFAULT '01a18ec7-c6bc-75f5-be0e-2b4632feb162',
    "reservedCompanies" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reservedSeededAt" TIMESTAMP(3),
    "updatedByEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sdr_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sdr_lane" (
    "lane" TEXT NOT NULL,
    "paused" BOOLEAN NOT NULL DEFAULT true,
    "pausedReason" TEXT,
    "tokenBudget" INTEGER NOT NULL DEFAULT 1200000,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "lastRunAt" TIMESTAMP(3),
    "updatedByEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sdr_lane_pkey" PRIMARY KEY ("lane")
);

-- CreateTable
CREATE TABLE "sdr_run" (
    "id" TEXT NOT NULL,
    "lane" TEXT NOT NULL,
    "slotKey" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'live',
    "status" TEXT NOT NULL DEFAULT 'running',
    "blockedReason" TEXT,
    "error" TEXT,
    "counts" JSONB NOT NULL DEFAULT '{}',
    "lines" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "limitOverride" INTEGER,
    "tokenBudget" INTEGER NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "startedByEmail" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "sdr_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sdr_ledger" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "lane" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "ptDate" TEXT NOT NULL,
    "contactId" TEXT,
    "accountId" TEXT,
    "campaignId" TEXT,
    "sequenceId" TEXT,
    "issueId" TEXT,
    "stage" TEXT,
    "reasonCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sdr_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sdr_run_lane_startedAt_idx" ON "sdr_run"("lane", "startedAt");

-- CreateIndex
CREATE INDEX "sdr_run_startedAt_idx" ON "sdr_run"("startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "sdr_run_lane_slotKey_key" ON "sdr_run"("lane", "slotKey");

-- CreateIndex
CREATE UNIQUE INDEX "sdr_ledger_key_key" ON "sdr_ledger"("key");

-- CreateIndex
CREATE INDEX "sdr_ledger_lane_ptDate_idx" ON "sdr_ledger"("lane", "ptDate");

-- CreateIndex
CREATE INDEX "sdr_ledger_kind_contactId_idx" ON "sdr_ledger"("kind", "contactId");

-- CreateIndex
CREATE INDEX "sdr_ledger_campaignId_contactId_idx" ON "sdr_ledger"("campaignId", "contactId");

-- CreateIndex
CREATE INDEX "sdr_ledger_createdAt_idx" ON "sdr_ledger"("createdAt");


-- A run's outcome is written once by finalize. "succeeded" can never carry
-- an error or a blocked reason, "failed" always names its error and
-- "blocked" its reason, so the command center cannot show a failed or
-- blocked run as succeeded.
ALTER TABLE "sdr_run" ADD CONSTRAINT "sdr_run_status_check" CHECK (
  ("status" = 'running' AND "finishedAt" IS NULL)
  OR ("status" = 'succeeded' AND "error" IS NULL AND "blockedReason" IS NULL AND "finishedAt" IS NOT NULL)
  OR ("status" = 'failed' AND "error" IS NOT NULL AND "finishedAt" IS NOT NULL)
  OR ("status" = 'blocked' AND "blockedReason" IS NOT NULL AND "finishedAt" IS NOT NULL)
);

-- Lanes exist from the start, paused, so nothing runs until each is unpaused
-- after its canary.
INSERT INTO "sdr_lane" ("lane", "paused", "pausedReason", "updatedAt") VALUES
  ('email_outbound', true, 'new', CURRENT_TIMESTAMP),
  ('linkedin_outbound', true, 'new', CURRENT_TIMESTAMP),
  ('reply_watch', true, 'new', CURRENT_TIMESTAMP),
  ('daily_report', true, 'new', CURRENT_TIMESTAMP)
ON CONFLICT ("lane") DO NOTHING;
