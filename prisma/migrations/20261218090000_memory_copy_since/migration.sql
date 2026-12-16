SET LOCAL lock_timeout = '10s';

-- When somebody asked for a copy of their memory in their own HydraDB. Nobody
-- has yet: the keys that are saved are from before there was such a copy, for
-- something else.
-- AlterTable
ALTER TABLE "composio_claw_instance" ADD COLUMN "memoryCopySince" TIMESTAMP(3);
