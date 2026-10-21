-- AlterEnum
ALTER TYPE "MessageSource" ADD VALUE 'whatsapp';

-- CreateTable
CREATE TABLE "device_code" (
    "id" TEXT NOT NULL,
    "deviceCode" TEXT NOT NULL,
    "userCode" TEXT NOT NULL,
    "userId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL,
    "lastPolledAt" TIMESTAMP(3),
    "pollingInterval" INTEGER,
    "clientId" TEXT,
    "scope" TEXT,

    CONSTRAINT "device_code_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_channel_identity" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "externalUserId" TEXT NOT NULL,
    "displayHint" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "linkedAt" TIMESTAMP(3),
    "lastInboundAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistant_channel_identity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_channel_link_code" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_channel_link_code_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_inbound_event" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'received',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_inbound_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_push_device" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'expo',
    "token" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "deviceName" TEXT,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_push_device_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "device_code_deviceCode_key" ON "device_code"("deviceCode");

-- CreateIndex
CREATE INDEX "device_code_userCode_idx" ON "device_code"("userCode");

-- CreateIndex
CREATE INDEX "assistant_channel_identity_instanceId_kind_idx" ON "assistant_channel_identity"("instanceId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_channel_identity_kind_externalUserId_key" ON "assistant_channel_identity"("kind", "externalUserId");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_channel_link_code_codeHash_key" ON "assistant_channel_link_code"("codeHash");

-- CreateIndex
CREATE INDEX "assistant_channel_link_code_instanceId_kind_idx" ON "assistant_channel_link_code"("instanceId", "kind");

-- CreateIndex
CREATE INDEX "assistant_inbound_event_source_senderId_status_createdAt_idx" ON "assistant_inbound_event"("source", "senderId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_inbound_event_source_externalId_key" ON "assistant_inbound_event"("source", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_push_device_token_key" ON "assistant_push_device"("token");

-- CreateIndex
CREATE INDEX "assistant_push_device_instanceId_revokedAt_idx" ON "assistant_push_device"("instanceId", "revokedAt");

-- AddForeignKey
ALTER TABLE "assistant_channel_identity" ADD CONSTRAINT "assistant_channel_identity_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "composio_claw_instance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_channel_link_code" ADD CONSTRAINT "assistant_channel_link_code_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "composio_claw_instance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_push_device" ADD CONSTRAINT "assistant_push_device_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "composio_claw_instance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

