import { z } from "zod";

export const getMemoriesInput = z.object({
  // HydraDB lists by page, so the cursor is the next page number.
  cursor: z.string().regex(/^\d+$/).optional(),
  limit: z.number().min(1).max(100).default(20),
});

export type GetMemoriesInput = z.infer<typeof getMemoriesInput>;

export const memoryRow = z.object({
  id: z.string(),
  content: z.string(),
  category: z.string(),
  // HydraDB may omit the timestamp on older items.
  createdAt: z.coerce.date().nullable(),
});

export type MemoryRow = z.infer<typeof memoryRow>;
