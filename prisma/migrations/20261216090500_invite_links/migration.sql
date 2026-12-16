SET LOCAL lock_timeout = '10s';

-- AlterTable
ALTER TABLE "office_space_invite" ADD COLUMN "maxUses" INTEGER,
ADD COLUMN "useCount" INTEGER NOT NULL DEFAULT 0,
ALTER COLUMN "email" DROP NOT NULL;
