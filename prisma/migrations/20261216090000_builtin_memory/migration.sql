-- Memory in this database (src/server/memory), in six migrations. Everything in
-- them only adds, or loosens a column, so the version of the app that is live
-- while they run keeps working. Each is a transaction of its own and locks at
-- most one table that is in use, so it can't hold one while it waits for
-- another that somebody's request holds. One that can't get its lock gives up
-- instead of keeping everybody else waiting behind it.
SET LOCAL lock_timeout = '10s';

-- CreateTable
CREATE TABLE "composio_claw_memory_item" (
    "ownerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "instanceId" TEXT,
    "spaceId" TEXT,
    "title" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "url" TEXT,
    "bucket" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "auto" BOOLEAN NOT NULL DEFAULT false,
    "conversationId" TEXT,
    "contentHash" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "indexedAt" TIMESTAMP(3),

    CONSTRAINT "composio_claw_memory_item_pkey" PRIMARY KEY ("ownerId","kind","id"),
    CONSTRAINT "composio_claw_memory_item_kind_check" CHECK ("kind" IN ('memory', 'document')),
    -- One owner, and ownerId is that owner: what every query filters on can't
    -- disagree with what the foreign keys delete by.
    CONSTRAINT "composio_claw_memory_item_owner_check" CHECK (
        num_nonnulls("instanceId", "spaceId") = 1
        AND "ownerId" = COALESCE("instanceId", "spaceId")
    )
);

-- CreateTable
CREATE TABLE "composio_claw_memory_passage" (
    "ownerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "searchText" TEXT,
    "extraWords" TEXT,

    CONSTRAINT "composio_claw_memory_passage_pkey" PRIMARY KEY ("ownerId","kind","itemId","seq")
);

-- CreateTable
CREATE TABLE "composio_claw_memory_index_removal" (
    "instanceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "composio_claw_memory_index_removal_pkey" PRIMARY KEY ("instanceId","kind","itemId")
);

-- CreateIndex
CREATE INDEX "composio_claw_memory_item_ownerId_kind_createdAt_id_idx" ON "composio_claw_memory_item"("ownerId", "kind", "createdAt" DESC, "id");

-- CreateIndex
CREATE INDEX "composio_claw_memory_item_instanceId_idx" ON "composio_claw_memory_item"("instanceId");

-- CreateIndex
CREATE INDEX "composio_claw_memory_item_spaceId_idx" ON "composio_claw_memory_item"("spaceId");

-- AddForeignKey
ALTER TABLE "composio_claw_memory_passage" ADD CONSTRAINT "composio_claw_memory_passage_ownerId_kind_itemId_fkey" FOREIGN KEY ("ownerId", "kind", "itemId") REFERENCES "composio_claw_memory_item"("ownerId", "kind", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable: first, because it takes the strongest of the locks needed here.
ALTER TABLE "composio_claw_instance" ADD COLUMN "memoryIndexError" TEXT;

-- AddForeignKey
ALTER TABLE "composio_claw_memory_item" ADD CONSTRAINT "composio_claw_memory_item_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "composio_claw_instance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "composio_claw_memory_index_removal" ADD CONSTRAINT "composio_claw_memory_index_removal_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "composio_claw_instance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
