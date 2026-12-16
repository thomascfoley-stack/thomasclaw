SET LOCAL lock_timeout = '10s';

-- AlterTable
ALTER TABLE "composio_claw_message" ADD COLUMN "memoryOff" BOOLEAN NOT NULL DEFAULT false;
