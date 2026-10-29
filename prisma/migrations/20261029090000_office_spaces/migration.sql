-- Agent passes replace the feed's own token (docs/bot-office.md, Spaces).
CREATE TABLE "office_agent_pass" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "tokenHint" TEXT NOT NULL,
    "scopes" TEXT[] DEFAULT ARRAY['report']::TEXT[],
    "useCount" INTEGER NOT NULL DEFAULT 0,
    "lastUsedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "office_agent_pass_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "office_agent_pass_tokenHash_key" ON "office_agent_pass"("tokenHash");
CREATE INDEX "office_agent_pass_userId_idx" ON "office_agent_pass"("userId");

ALTER TABLE "office_agent_pass" ADD CONSTRAINT "office_agent_pass_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Existing feed tokens keep working as report passes.
INSERT INTO "office_agent_pass" ("id", "userId", "name", "tokenHash", "tokenHint", "scopes", "useCount", "lastUsedAt", "expiresAt", "createdAt")
SELECT
    'pass_' || "id",
    "userId",
    "name",
    "tokenHash",
    "tokenHint",
    ARRAY['report']::TEXT[],
    "pushCount",
    "receivedAt",
    COALESCE("receivedAt", CURRENT_TIMESTAMP) + INTERVAL '90 days',
    "createdAt"
FROM "office_feed";

DROP INDEX "office_feed_tokenHash_key";
ALTER TABLE "office_feed" DROP COLUMN "tokenHash",
DROP COLUMN "tokenHint";

-- Space smoke breaks ride the cron contract on the space owner's instance.
ALTER TABLE "composio_claw_cron_job" ADD COLUMN "spaceId" TEXT;
CREATE INDEX "composio_claw_cron_job_spaceId_idx" ON "composio_claw_cron_job"("spaceId");

ALTER TABLE "office_smoke_break" ADD COLUMN "spaceId" TEXT;
CREATE INDEX "office_smoke_break_spaceId_startedAt_idx" ON "office_smoke_break"("spaceId", "startedAt" DESC);

-- Spaces.
CREATE TABLE "office_space" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "smokeBreakEnabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "office_space_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "office_space_ownerUserId_idx" ON "office_space"("ownerUserId");
ALTER TABLE "office_space" ADD CONSTRAINT "office_space_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "office_space_member" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',
    "emailIdeas" BOOLEAN NOT NULL DEFAULT true,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "office_space_member_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "office_space_member_spaceId_userId_key" ON "office_space_member"("spaceId", "userId");
CREATE INDEX "office_space_member_userId_idx" ON "office_space_member"("userId");
ALTER TABLE "office_space_member" ADD CONSTRAINT "office_space_member_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "office_space"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "office_space_member" ADD CONSTRAINT "office_space_member_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "office_space_invite" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "codeHint" TEXT NOT NULL,
    "invitedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedBy" TEXT,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "office_space_invite_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "office_space_invite_codeHash_key" ON "office_space_invite"("codeHash");
CREATE INDEX "office_space_invite_spaceId_idx" ON "office_space_invite"("spaceId");
ALTER TABLE "office_space_invite" ADD CONSTRAINT "office_space_invite_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "office_space"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "office_space_seat" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "headline" TEXT,
    "shareWork" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "office_space_seat_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "office_space_seat_spaceId_userId_botId_key" ON "office_space_seat"("spaceId", "userId", "botId");
CREATE INDEX "office_space_seat_userId_idx" ON "office_space_seat"("userId");
ALTER TABLE "office_space_seat" ADD CONSTRAINT "office_space_seat_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "office_space"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "office_space_item" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "hydraId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "botId" TEXT,
    "label" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "office_space_item_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "office_space_item_spaceId_hydraId_key" ON "office_space_item"("spaceId", "hydraId");
CREATE INDEX "office_space_item_spaceId_createdAt_idx" ON "office_space_item"("spaceId", "createdAt" DESC);
CREATE INDEX "office_space_item_userId_idx" ON "office_space_item"("userId");
ALTER TABLE "office_space_item" ADD CONSTRAINT "office_space_item_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "office_space"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "office_space_event" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT,
    "kind" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "office_space_event_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "office_space_event_spaceId_createdAt_idx" ON "office_space_event"("spaceId", "createdAt" DESC);
ALTER TABLE "office_space_event" ADD CONSTRAINT "office_space_event_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "office_space"("id") ON DELETE CASCADE ON UPDATE CASCADE;
