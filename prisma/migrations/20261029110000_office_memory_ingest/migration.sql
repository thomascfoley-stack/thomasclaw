-- Counts of what an outside agent has pushed into the owner's memory.
ALTER TABLE "office_feed" ADD COLUMN     "memoryCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lastMemoryAt" TIMESTAMP(3);
