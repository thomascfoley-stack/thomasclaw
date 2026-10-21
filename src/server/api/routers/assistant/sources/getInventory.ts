import { getSourceInventory } from "~/server/assistant/sources/inventory";
import { inventoryOutput } from "~/server/assistant/sources/sources.schema";
import { assistantProcedure } from "../assistant-procedure";

export const getInventory = assistantProcedure
  .output(inventoryOutput)
  .query(({ ctx }) => getSourceInventory(ctx.session.user.id));
