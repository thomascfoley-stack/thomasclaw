-- AlterTable
ALTER TABLE "composio_claw_instance" ADD COLUMN     "assistantTelegram" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "composio_claw_conversation" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'chat';

