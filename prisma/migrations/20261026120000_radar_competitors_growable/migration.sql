-- AlterTable
ALTER TABLE "radar_competitor" ADD COLUMN     "addedByEmail" TEXT,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "pausedAt" TIMESTAMP(3),
ADD COLUMN     "pausedByEmail" TEXT,
ADD COLUMN     "rosterRefreshedAt" TIMESTAMP(3),
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'seed';

-- AlterTable
ALTER TABLE "radar_scan" ADD COLUMN     "competitorIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
