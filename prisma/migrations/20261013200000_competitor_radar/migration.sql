-- CreateTable
CREATE TABLE "radar_settings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "slackSenderUserId" TEXT,
    "slackSenderEmail" TEXT,
    "slackSenderSetAt" TIMESTAMP(3),
    "slackChannelId" TEXT NOT NULL DEFAULT 'C0C8Y2MECM8',
    "slackChannelLabel" TEXT NOT NULL DEFAULT '#competitor-radar',
    "monitoredRoles" TEXT[] DEFAULT ARRAY['ae', 'sdr_bdr', 'sales_leader', 'account_manager', 'partnerships', 'solutions_engineer', 'ceo_founder']::TEXT[],
    "activityMaxItemsPerProfile" INTEGER NOT NULL DEFAULT 10,
    "activityBatchSize" INTEGER NOT NULL DEFAULT 50,
    "scanBudgetUsd" DOUBLE PRECISION NOT NULL DEFAULT 8,
    "monthlyBudgetUsd" DOUBLE PRECISION NOT NULL DEFAULT 400,
    "enrichMaxPersonsPerScan" INTEGER NOT NULL DEFAULT 300,
    "publishMaxAgeHours" INTEGER NOT NULL DEFAULT 72,
    "corroborationWindowDays" INTEGER NOT NULL DEFAULT 90,
    "digMaxItemsPerProfile" INTEGER NOT NULL DEFAULT 50,
    "digCooldownDays" INTEGER NOT NULL DEFAULT 30,
    "maxDigsPerScan" INTEGER NOT NULL DEFAULT 5,
    "digBudgetUsd" DOUBLE PRECISION NOT NULL DEFAULT 3,
    "lastSlackOkAt" TIMESTAMP(3),
    "lastSlackError" TEXT,
    "lastSlackErrorAt" TIMESTAMP(3),
    "updatedByEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "radar_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "radar_competitor" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "linkedinUrl" TEXT NOT NULL,
    "linkedinUniversalName" TEXT NOT NULL,
    "linkedinCompanyId" TEXT,
    "aliases" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "radar_competitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "radar_rep" (
    "id" TEXT NOT NULL,
    "competitorId" TEXT NOT NULL,
    "linkedinUrl" TEXT NOT NULL,
    "vanityUrl" TEXT,
    "linkedinProfileId" TEXT,
    "name" TEXT NOT NULL,
    "title" TEXT,
    "role" TEXT,
    "isCeo" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'active',
    "statusChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "location" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenInRosterAt" TIMESTAMP(3),
    "recheckRequestedAt" TIMESTAMP(3),
    "recheckMisses" INTEGER NOT NULL DEFAULT 0,
    "departedAt" TIMESTAMP(3),
    "departedToCompany" TEXT,
    "signalsFromAt" TIMESTAMP(3),
    "lastScannedAt" TIMESTAMP(3),
    "lastSignalAt" TIMESTAMP(3),
    "addedByEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "radar_rep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "radar_rep_event" (
    "id" TEXT NOT NULL,
    "repId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "fromValue" TEXT,
    "toValue" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" TEXT NOT NULL,
    "actorEmail" TEXT,
    "scanId" TEXT,
    "competitorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "radar_rep_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "radar_rep_monitor" (
    "id" TEXT NOT NULL,
    "repId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "monitoredSince" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "radar_rep_monitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "radar_person" (
    "id" TEXT NOT NULL,
    "personKey" TEXT NOT NULL,
    "linkedinProfileId" TEXT,
    "publicIdentifier" TEXT,
    "linkedinUrl" TEXT,
    "name" TEXT,
    "headline" TEXT,
    "title" TEXT,
    "companyId" TEXT,
    "companyName" TEXT,
    "location" TEXT,
    "website" TEXT,
    "isUsLocation" BOOLEAN NOT NULL DEFAULT false,
    "isTechnical" BOOLEAN NOT NULL DEFAULT false,
    "personaReason" TEXT,
    "isIcpBuyer" BOOLEAN NOT NULL DEFAULT false,
    "icpLevel" TEXT,
    "enrichStatus" TEXT NOT NULL DEFAULT 'pending',
    "enrichAttempts" INTEGER NOT NULL DEFAULT 0,
    "enrichRequestedAt" TIMESTAMP(3),
    "enrichedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "radar_person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "radar_company" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "universalName" TEXT,
    "linkedinCompanyId" TEXT,
    "nameKey" TEXT,
    "linkedinUrl" TEXT,
    "domain" TEXT,
    "excludedAs" TEXT,
    "competitorId" TEXT,
    "icpFit" INTEGER,
    "icpFitSource" TEXT,
    "icpFitUpdatedAt" TIMESTAMP(3),
    "tier" TEXT,
    "previousTier" TEXT,
    "tierReason" TEXT,
    "tierComputedAt" TIMESTAMP(3),
    "tierChangedAt" TIMESTAMP(3),
    "signals30d" INTEGER NOT NULL DEFAULT 0,
    "people30d" INTEGER NOT NULL DEFAULT 0,
    "competitors30d" TEXT[],
    "icpBuyers30d" INTEGER NOT NULL DEFAULT 0,
    "hasIcpBuyer" BOOLEAN NOT NULL DEFAULT false,
    "firstSignalAt" TIMESTAMP(3),
    "lastSignalAt" TIMESTAMP(3),
    "alertedTier" TEXT,
    "alertedAt" TIMESTAMP(3),
    "alertPendingTier" TEXT,
    "alertClaimToken" TEXT,
    "alertClaimedAt" TIMESTAMP(3),
    "alertSendingAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "radar_company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "radar_signal" (
    "id" TEXT NOT NULL,
    "repId" TEXT NOT NULL,
    "competitorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "reactionType" TEXT,
    "reactionTarget" TEXT,
    "repIsCeo" BOOLEAN NOT NULL DEFAULT false,
    "postId" TEXT,
    "postUrl" TEXT NOT NULL,
    "actionUrl" TEXT NOT NULL,
    "postText" TEXT,
    "commentText" TEXT,
    "postedAt" TIMESTAMP(3),
    "actedAt" TIMESTAMP(3) NOT NULL,
    "actedAtExact" BOOLEAN NOT NULL DEFAULT true,
    "isBaseline" BOOLEAN NOT NULL DEFAULT false,
    "authorType" TEXT NOT NULL,
    "authorPersonId" TEXT,
    "authorName" TEXT,
    "authorHeadline" TEXT,
    "authorLinkedinUrl" TEXT,
    "companyId" TEXT,
    "status" TEXT NOT NULL,
    "excludedReason" TEXT,
    "readyAt" TIMESTAMP(3),
    "publishableAt" TIMESTAMP(3),
    "firstSeenScanId" TEXT NOT NULL,
    "firstSeenRunId" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishClaimToken" TEXT,
    "publishClaimedAt" TIMESTAMP(3),
    "publishSendingAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "publishSlackTs" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "radar_signal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "radar_scan" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "slotKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'starting',
    "statusChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requestedBy" TEXT,
    "lockedBy" TEXT,
    "lockedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "tiersAsOf" TIMESTAMP(3),
    "repsPlanned" INTEGER NOT NULL DEFAULT 0,
    "repsSkipped" INTEGER NOT NULL DEFAULT 0,
    "runsTotal" INTEGER NOT NULL DEFAULT 0,
    "runsFailed" INTEGER NOT NULL DEFAULT 0,
    "itemsFetched" INTEGER NOT NULL DEFAULT 0,
    "signalsInserted" INTEGER NOT NULL DEFAULT 0,
    "baselineSignals" INTEGER NOT NULL DEFAULT 0,
    "signalsReady" INTEGER NOT NULL DEFAULT 0,
    "signalsExcluded" INTEGER NOT NULL DEFAULT 0,
    "personsEnriched" INTEGER NOT NULL DEFAULT 0,
    "digsStarted" INTEGER NOT NULL DEFAULT 0,
    "digSignals" INTEGER NOT NULL DEFAULT 0,
    "digPlannedAt" TIMESTAMP(3),
    "digEnrichAt" TIMESTAMP(3),
    "signalsPublished" INTEGER NOT NULL DEFAULT 0,
    "escalations" INTEGER NOT NULL DEFAULT 0,
    "repsJoined" INTEGER NOT NULL DEFAULT 0,
    "repsDeparted" INTEGER NOT NULL DEFAULT 0,
    "repsOutOfScope" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "error" TEXT,
    "noticeClaimToken" TEXT,
    "noticeClaimedAt" TIMESTAMP(3),
    "noticeSendingAt" TIMESTAMP(3),
    "noticeParts" INTEGER NOT NULL DEFAULT 0,
    "noticeSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "radar_scan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "radar_apify_run" (
    "id" TEXT NOT NULL,
    "scanId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "batchNo" INTEGER NOT NULL,
    "actorName" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "repIds" TEXT[],
    "personIds" TEXT[],
    "isBaseline" BOOLEAN NOT NULL DEFAULT false,
    "competitorId" TEXT,
    "maxItems" INTEGER,
    "maxChargeUsd" DOUBLE PRECISION,
    "apifyRunId" TEXT,
    "apifyActId" TEXT,
    "datasetId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "apifyStatus" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedBy" TEXT,
    "lockedAt" TIMESTAMP(3),
    "lastPolledAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "processedAt" TIMESTAMP(3),
    "processedOffset" INTEGER NOT NULL DEFAULT 0,
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "insertedCount" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "radar_apify_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "radar_ceo_lead" (
    "id" TEXT NOT NULL,
    "competitorId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "ceoRepId" TEXT NOT NULL,
    "triggeringSignalId" TEXT,
    "ceoActedAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "statusChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "firstSeenScanId" TEXT,
    "lastEvaluatedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "digScanId" TEXT,
    "digRunIds" TEXT[],
    "digStartedAt" TIMESTAMP(3),
    "digCompletedAt" TIMESTAMP(3),
    "lastDigAt" TIMESTAMP(3),
    "digAttempts" INTEGER NOT NULL DEFAULT 0,
    "digSkipReason" TEXT,
    "repsChecked" INTEGER NOT NULL DEFAULT 0,
    "corroboratingSignalIds" TEXT[],
    "corroboratedAt" TIMESTAMP(3),
    "tierReason" TEXT,
    "announcedStatus" TEXT,
    "announcePendingStatus" TEXT,
    "announceClaimToken" TEXT,
    "announceClaimedAt" TIMESTAMP(3),
    "announceSendingAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "radar_ceo_lead_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "radar_competitor_slug_key" ON "radar_competitor"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "radar_competitor_linkedinUniversalName_key" ON "radar_competitor"("linkedinUniversalName");

-- CreateIndex
CREATE UNIQUE INDEX "radar_competitor_linkedinCompanyId_key" ON "radar_competitor"("linkedinCompanyId");

-- CreateIndex
CREATE UNIQUE INDEX "radar_rep_linkedinUrl_key" ON "radar_rep"("linkedinUrl");

-- CreateIndex
CREATE UNIQUE INDEX "radar_rep_vanityUrl_key" ON "radar_rep"("vanityUrl");

-- CreateIndex
CREATE UNIQUE INDEX "radar_rep_linkedinProfileId_key" ON "radar_rep"("linkedinProfileId");

-- CreateIndex
CREATE INDEX "radar_rep_competitorId_status_idx" ON "radar_rep"("competitorId", "status");

-- CreateIndex
CREATE INDEX "radar_rep_status_role_idx" ON "radar_rep"("status", "role");

-- CreateIndex
CREATE INDEX "radar_rep_event_repId_at_idx" ON "radar_rep_event"("repId", "at" DESC);

-- CreateIndex
CREATE INDEX "radar_rep_event_scanId_idx" ON "radar_rep_event"("scanId");

-- CreateIndex
CREATE INDEX "radar_rep_event_source_at_idx" ON "radar_rep_event"("source", "at");

-- CreateIndex
CREATE UNIQUE INDEX "radar_rep_monitor_repId_kind_key" ON "radar_rep_monitor"("repId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "radar_person_personKey_key" ON "radar_person"("personKey");

-- CreateIndex
CREATE UNIQUE INDEX "radar_person_linkedinProfileId_key" ON "radar_person"("linkedinProfileId");

-- CreateIndex
CREATE INDEX "radar_person_enrichStatus_enrichAttempts_idx" ON "radar_person"("enrichStatus", "enrichAttempts");

-- CreateIndex
CREATE INDEX "radar_person_companyId_idx" ON "radar_person"("companyId");

-- CreateIndex
CREATE INDEX "radar_person_publicIdentifier_idx" ON "radar_person"("publicIdentifier");

-- CreateIndex
CREATE UNIQUE INDEX "radar_company_universalName_key" ON "radar_company"("universalName");

-- CreateIndex
CREATE UNIQUE INDEX "radar_company_linkedinCompanyId_key" ON "radar_company"("linkedinCompanyId");

-- CreateIndex
CREATE UNIQUE INDEX "radar_company_nameKey_key" ON "radar_company"("nameKey");

-- CreateIndex
CREATE INDEX "radar_company_tier_lastSignalAt_idx" ON "radar_company"("tier", "lastSignalAt" DESC);

-- CreateIndex
CREATE INDEX "radar_company_lastSignalAt_idx" ON "radar_company"("lastSignalAt" DESC);

-- CreateIndex
CREATE INDEX "radar_company_alertClaimToken_idx" ON "radar_company"("alertClaimToken");

-- CreateIndex
CREATE INDEX "radar_signal_status_actedAt_idx" ON "radar_signal"("status", "actedAt" DESC);

-- CreateIndex
CREATE INDEX "radar_signal_companyId_actedAt_idx" ON "radar_signal"("companyId", "actedAt" DESC);

-- CreateIndex
CREATE INDEX "radar_signal_repId_actedAt_idx" ON "radar_signal"("repId", "actedAt" DESC);

-- CreateIndex
CREATE INDEX "radar_signal_competitorId_actedAt_idx" ON "radar_signal"("competitorId", "actedAt" DESC);

-- CreateIndex
CREATE INDEX "radar_signal_publishClaimToken_publishableAt_idx" ON "radar_signal"("publishClaimToken", "publishableAt");

-- CreateIndex
CREATE INDEX "radar_signal_authorPersonId_idx" ON "radar_signal"("authorPersonId");

-- CreateIndex
CREATE INDEX "radar_signal_firstSeenScanId_idx" ON "radar_signal"("firstSeenScanId");

-- CreateIndex
CREATE UNIQUE INDEX "radar_signal_repId_kind_externalId_key" ON "radar_signal"("repId", "kind", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "radar_scan_slotKey_key" ON "radar_scan"("slotKey");

-- CreateIndex
CREATE INDEX "radar_scan_kind_status_idx" ON "radar_scan"("kind", "status");

-- CreateIndex
CREATE INDEX "radar_scan_kind_completedAt_idx" ON "radar_scan"("kind", "completedAt" DESC);

-- CreateIndex
CREATE INDEX "radar_scan_kind_tiersAsOf_idx" ON "radar_scan"("kind", "tiersAsOf" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "radar_apify_run_apifyRunId_key" ON "radar_apify_run"("apifyRunId");

-- CreateIndex
CREATE INDEX "radar_apify_run_status_updatedAt_idx" ON "radar_apify_run"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "radar_apify_run_scanId_status_idx" ON "radar_apify_run"("scanId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "radar_apify_run_scanId_purpose_batchNo_key" ON "radar_apify_run"("scanId", "purpose", "batchNo");

-- CreateIndex
CREATE INDEX "radar_ceo_lead_status_expiresAt_idx" ON "radar_ceo_lead"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "radar_ceo_lead_companyId_idx" ON "radar_ceo_lead"("companyId");

-- CreateIndex
CREATE INDEX "radar_ceo_lead_digScanId_idx" ON "radar_ceo_lead"("digScanId");

-- CreateIndex
CREATE INDEX "radar_ceo_lead_announceClaimToken_idx" ON "radar_ceo_lead"("announceClaimToken");

-- CreateIndex
CREATE UNIQUE INDEX "radar_ceo_lead_competitorId_companyId_key" ON "radar_ceo_lead"("competitorId", "companyId");

-- AddForeignKey
ALTER TABLE "radar_rep" ADD CONSTRAINT "radar_rep_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "radar_competitor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "radar_rep_event" ADD CONSTRAINT "radar_rep_event_repId_fkey" FOREIGN KEY ("repId") REFERENCES "radar_rep"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "radar_rep_event" ADD CONSTRAINT "radar_rep_event_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "radar_competitor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "radar_rep_monitor" ADD CONSTRAINT "radar_rep_monitor_repId_fkey" FOREIGN KEY ("repId") REFERENCES "radar_rep"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "radar_person" ADD CONSTRAINT "radar_person_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "radar_company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "radar_signal" ADD CONSTRAINT "radar_signal_repId_fkey" FOREIGN KEY ("repId") REFERENCES "radar_rep"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "radar_signal" ADD CONSTRAINT "radar_signal_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "radar_competitor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "radar_signal" ADD CONSTRAINT "radar_signal_authorPersonId_fkey" FOREIGN KEY ("authorPersonId") REFERENCES "radar_person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "radar_signal" ADD CONSTRAINT "radar_signal_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "radar_company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "radar_signal" ADD CONSTRAINT "radar_signal_firstSeenScanId_fkey" FOREIGN KEY ("firstSeenScanId") REFERENCES "radar_scan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "radar_apify_run" ADD CONSTRAINT "radar_apify_run_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "radar_scan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "radar_ceo_lead" ADD CONSTRAINT "radar_ceo_lead_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "radar_competitor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "radar_ceo_lead" ADD CONSTRAINT "radar_ceo_lead_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "radar_company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "radar_ceo_lead" ADD CONSTRAINT "radar_ceo_lead_ceoRepId_fkey" FOREIGN KEY ("ceoRepId") REFERENCES "radar_rep"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "radar_ceo_lead" ADD CONSTRAINT "radar_ceo_lead_triggeringSignalId_fkey" FOREIGN KEY ("triggeringSignalId") REFERENCES "radar_signal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written (Prisma cannot express partial unique indexes): at most one
-- ACTIVE scan per kind. startActivityScan/startRosterScan insert the scan row
-- and treat the P2002 from this index (or from slotKey) as "skip"; this closes
-- the check-then-insert race between Vercel cron, QStash, the tick catch-up
-- and manual triggers. Terminal statuses are outside the predicate.
CREATE UNIQUE INDEX IF NOT EXISTS "radar_scan_one_active_per_kind"
  ON "radar_scan" ("kind")
  WHERE "status" IN ('starting', 'running', 'enriching', 'finalizing');
