-- AlterTable
ALTER TABLE "composio_claw_instance" ADD COLUMN "claudeCodeToken" TEXT;
ALTER TABLE "composio_claw_instance" ADD COLUMN "claudeCodeConnectedAt" TIMESTAMP(3);
ALTER TABLE "composio_claw_instance" ADD COLUMN "codexAuth" TEXT;
ALTER TABLE "composio_claw_instance" ADD COLUMN "codexAccount" TEXT;
ALTER TABLE "composio_claw_instance" ADD COLUMN "codexConnectedAt" TIMESTAMP(3);
ALTER TABLE "composio_claw_instance" ADD COLUMN "codexPairHash" TEXT;
ALTER TABLE "composio_claw_instance" ADD COLUMN "codexPairExpiresAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "composio_claw_instance_codexPairHash_key" ON "composio_claw_instance"("codexPairHash");
