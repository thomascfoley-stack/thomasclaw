import { z } from "zod";

// The most a search gives back: its best matches, without further pages.
export const SEARCH_RESULTS = 40;

export const getMemoriesInput = z.object({
  // The list is in pages, so the cursor is the next page number.
  cursor: z.string().regex(/^\d+$/).optional(),
  limit: z.number().min(1).max(100).default(20),
  // Search the memories instead of listing them newest first.
  query: z.string().trim().max(200).optional(),
  // Only this bucket's memories (General also holds untagged ones).
  bucket: z.string().trim().min(1).max(64).optional(),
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
