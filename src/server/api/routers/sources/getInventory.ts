import { getSourceInventory } from "~/server/knowledge/sources/inventory";
import { inventoryOutput } from "~/server/knowledge/sources/sources.schema";
import { sourcesProcedure } from "./sources-procedure";

export const getInventory = sourcesProcedure
  .output(inventoryOutput)
  .query(({ ctx }) => getSourceInventory(ctx.session.user.id));
