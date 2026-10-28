-- AlterTable
ALTER TABLE "composio_claw_instance" ADD COLUMN     "smokeBreakEmail" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "smokeBreakEnabled" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "office_smoke_break" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "dayKey" TEXT NOT NULL,
    "trigger" TEXT NOT NULL DEFAULT 'schedule',
    "status" TEXT NOT NULL DEFAULT 'running',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "participants" JSONB NOT NULL,
    "transcript" JSONB,
    "ideas" JSONB,
    "emailTo" TEXT,
    "emailSentAt" TIMESTAMP(3),
    "emailError" TEXT,
    "error" TEXT,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "office_smoke_break_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "office_smoke_break_instanceId_startedAt_idx" ON "office_smoke_break"("instanceId", "startedAt" DESC);

-- AddForeignKey
ALTER TABLE "office_smoke_break" ADD CONSTRAINT "office_smoke_break_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "composio_claw_instance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
