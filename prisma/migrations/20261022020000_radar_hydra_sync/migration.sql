-- AlterTable
ALTER TABLE "radar_settings" ADD COLUMN     "hydraSyncCursors" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "hydraSyncError" TEXT,
ADD COLUMN     "hydraSyncErrorAt" TIMESTAMP(3),
ADD COLUMN     "hydraSyncLockedAt" TIMESTAMP(3),
ADD COLUMN     "hydraSyncLockedBy" TEXT,
ADD COLUMN     "hydraSyncedAt" TIMESTAMP(3);
