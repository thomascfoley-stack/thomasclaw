-- The order the user dragged their agents into. NULL means never placed:
-- those sort after placed agents, by name, which is today's order.
ALTER TABLE "composio_claw_conversation" ADD COLUMN "agentOrder" INTEGER;
