-- Signal quality (docs/competitor-radar.md 4.9): noise vs signal verdicts on
-- radar_signal (with the unjudged retry time), ended-experience company keys
-- on radar_person (ex-colleague rule; pastCompaniesAt null = captured before
-- this column existed, re-enriched once in spare slots), the "Re-check
-- signals" / "Post held signals" markers and the judge's circuit breaker on
-- radar_settings, the LLM judge's verdict cache with its per-post claim
-- (radar_post_verdict) and the judge spend ledger (radar_judge_call).
-- Additive only: nullable columns or columns with defaults, two new tables,
-- new indexes. Generated offline with prisma migrate diff from origin/main's
-- schema; never applied by hand.
-- AlterTable
ALTER TABLE "radar_settings" ADD COLUMN     "heldSignalsReleasedAt" TIMESTAMP(3),
ADD COLUMN     "qualityJudgePausedUntil" TIMESTAMP(3),
ADD COLUMN     "qualityRecheckCompletedAt" TIMESTAMP(3),
ADD COLUMN     "qualityRecheckRequestedAt" TIMESTAMP(3),
ADD COLUMN     "qualityRecheckRequestedBy" TEXT;

-- AlterTable
ALTER TABLE "radar_person" ADD COLUMN     "pastCompanies" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "pastCompaniesAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "radar_signal" ADD COLUMN     "heldReleasedAt" TIMESTAMP(3),
ADD COLUMN     "qualityCheckedAt" TIMESTAMP(3),
ADD COLUMN     "qualityReason" TEXT,
ADD COLUMN     "qualityRetryAt" TIMESTAMP(3),
ADD COLUMN     "qualitySource" TEXT,
ADD COLUMN     "qualityStrength" INTEGER,
ADD COLUMN     "qualityVerdict" TEXT;

-- CreateTable
CREATE TABLE "radar_post_verdict" (
    "id" TEXT NOT NULL,
    "postKey" TEXT NOT NULL,
    "authorPersonId" TEXT NOT NULL,
    "verdict" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "strength" INTEGER,
    "model" TEXT NOT NULL DEFAULT '',
    "actions" TEXT NOT NULL DEFAULT '',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMP(3),
    "claimToken" TEXT,
    "claimedAt" TIMESTAMP(3),
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "judgedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "radar_post_verdict_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "radar_judge_call" (
    "id" TEXT NOT NULL,
    "postKey" TEXT NOT NULL,
    "authorKey" TEXT NOT NULL,
    "passToken" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "radar_judge_call_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "radar_post_verdict_judgedAt_idx" ON "radar_post_verdict"("judgedAt");

-- CreateIndex
CREATE UNIQUE INDEX "radar_post_verdict_postKey_authorPersonId_key" ON "radar_post_verdict"("postKey", "authorPersonId");

-- CreateIndex
CREATE INDEX "radar_judge_call_createdAt_idx" ON "radar_judge_call"("createdAt");

-- CreateIndex
CREATE INDEX "radar_signal_status_qualityVerdict_idx" ON "radar_signal"("status", "qualityVerdict");

