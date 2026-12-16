-- CreateTable
CREATE TABLE "composio_claw_chat_attachment" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "composio_claw_chat_attachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "composio_claw_chat_attachment_instanceId_idx" ON "composio_claw_chat_attachment"("instanceId");

-- CreateIndex
CREATE INDEX "composio_claw_chat_attachment_messageId_idx" ON "composio_claw_chat_attachment"("messageId");

-- AddForeignKey
ALTER TABLE "composio_claw_chat_attachment" ADD CONSTRAINT "composio_claw_chat_attachment_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "composio_claw_instance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "composio_claw_chat_attachment" ADD CONSTRAINT "composio_claw_chat_attachment_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "composio_claw_message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

