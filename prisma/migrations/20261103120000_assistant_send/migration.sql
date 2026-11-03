-- CreateTable
CREATE TABLE "assistant_send" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "draftId" TEXT NOT NULL,
    "threadId" TEXT,
    "previewHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'sending',
    "claimToken" TEXT,
    "claimedAt" TIMESTAMP(3),
    "sendingAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "sentMessageId" TEXT,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistant_send_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assistant_send_instanceId_createdAt_idx" ON "assistant_send"("instanceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_send_instanceId_draftId_key" ON "assistant_send"("instanceId", "draftId");

-- AddForeignKey
ALTER TABLE "assistant_send" ADD CONSTRAINT "assistant_send_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "composio_claw_instance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
