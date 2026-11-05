-- AlterTable
ALTER TABLE "composio_claw_instance" ADD COLUMN     "hydraTurnBackfillCursor" TEXT,
ADD COLUMN     "hydraTurnBackfillDoneAt" TIMESTAMP(3);
