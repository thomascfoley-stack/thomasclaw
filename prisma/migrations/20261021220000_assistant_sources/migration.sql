-- CreateTable
CREATE TABLE "assistant_source" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "toolkitSlug" TEXT NOT NULL,
    "connectedAccountId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "backfillDays" INTEGER NOT NULL DEFAULT 7,
    "exclusions" JSONB,
    "checkpoint" JSONB,
    "backfillCompletedAt" TIMESTAMP(3),
    "recordCount" INTEGER NOT NULL DEFAULT 0,
    "syncLockedAt" TIMESTAMP(3),
    "syncLockedBy" TEXT,
    "lastSyncStartedAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastErrorAt" TIMESTAMP(3),
    "triggerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistant_source_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_source_record" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "hydraId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT,
    "occurredAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'queued',
    "deletePending" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMP(3),
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistant_source_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_sync_run" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "fetched" INTEGER NOT NULL DEFAULT 0,
    "ingested" INTEGER NOT NULL DEFAULT 0,
    "unchanged" INTEGER NOT NULL DEFAULT 0,
    "deleted" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "assistant_sync_run_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assistant_source_status_lastSyncedAt_idx" ON "assistant_source"("status", "lastSyncedAt");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_source_instanceId_connectedAccountId_kind_key" ON "assistant_source"("instanceId", "connectedAccountId", "kind");

-- CreateIndex
CREATE INDEX "assistant_source_record_sourceId_deletePending_idx" ON "assistant_source_record"("sourceId", "deletePending");

-- CreateIndex
CREATE INDEX "assistant_source_record_instanceId_occurredAt_idx" ON "assistant_source_record"("instanceId", "occurredAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "assistant_source_record_sourceId_externalId_key" ON "assistant_source_record"("sourceId", "externalId");

-- CreateIndex
CREATE INDEX "assistant_sync_run_sourceId_startedAt_idx" ON "assistant_sync_run"("sourceId", "startedAt" DESC);

-- AddForeignKey
ALTER TABLE "assistant_source" ADD CONSTRAINT "assistant_source_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "composio_claw_instance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_source_record" ADD CONSTRAINT "assistant_source_record_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "assistant_source"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_sync_run" ADD CONSTRAINT "assistant_sync_run_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "assistant_source"("id") ON DELETE CASCADE ON UPDATE CASCADE;

