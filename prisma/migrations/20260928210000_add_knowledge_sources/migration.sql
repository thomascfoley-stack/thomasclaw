-- AlterTable
ALTER TABLE "composio_claw_instance" ADD COLUMN     "hydraMemoryMigratedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "composio_claw_knowledge_source" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "bucketSlug" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "hydraId" TEXT NOT NULL,
    "fileName" TEXT,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "url" TEXT,
    "appType" TEXT,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "error" TEXT,
    "syncDaily" BOOLEAN NOT NULL DEFAULT false,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "composio_claw_knowledge_source_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "composio_claw_knowledge_source_instanceId_createdAt_idx" ON "composio_claw_knowledge_source"("instanceId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "composio_claw_knowledge_source_syncDaily_lastSyncedAt_idx" ON "composio_claw_knowledge_source"("syncDaily", "lastSyncedAt");

-- CreateIndex
CREATE UNIQUE INDEX "composio_claw_knowledge_source_instanceId_hydraId_key" ON "composio_claw_knowledge_source"("instanceId", "hydraId");

-- AddForeignKey
ALTER TABLE "composio_claw_knowledge_source" ADD CONSTRAINT "composio_claw_knowledge_source_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "composio_claw_instance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
