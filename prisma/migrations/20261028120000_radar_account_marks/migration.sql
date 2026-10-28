-- AlterTable
ALTER TABLE "radar_company" ADD COLUMN     "crmRef" TEXT,
ADD COLUMN     "markNote" TEXT,
ADD COLUMN     "markSource" TEXT,
ADD COLUMN     "markedAs" TEXT,
ADD COLUMN     "markedAt" TIMESTAMP(3),
ADD COLUMN     "markedByEmail" TEXT;

-- CreateIndex
CREATE INDEX "radar_company_markedAs_idx" ON "radar_company"("markedAs");

