SET LOCAL lock_timeout = '10s';

-- AddForeignKey
ALTER TABLE "composio_claw_memory_item" ADD CONSTRAINT "composio_claw_memory_item_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "office_space"("id") ON DELETE CASCADE ON UPDATE CASCADE;
