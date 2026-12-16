import { z } from "zod";

export const ITEMS_PAGE = 40;
export const ITEMS_MAX = 1_000;

export const listItemsInput = z.object({
  spaceId: z.string().min(1),
  limit: z.number().int().min(1).max(ITEMS_MAX).default(ITEMS_PAGE),
  botLines: z.boolean().default(true),
});
