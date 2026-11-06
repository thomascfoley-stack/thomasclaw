import { z } from "zod";

export const searchMemoriesShape = {
  query: z
    .string()
    .trim()
    .min(1)
    .max(2_000)
    .describe("What to look for, in plain words."),
  bucket: z
    .string()
    .max(80)
    .optional()
    .describe(
      "Only search this memory bucket (slug or name, e.g. general). Omit to search every bucket; list_memory_buckets lists them.",
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(25)
    .optional()
    .describe("How many memories to return (default 8)."),
};

export const searchMemoriesInput = z.object(searchMemoriesShape);
export type SearchMemoriesInput = z.infer<typeof searchMemoriesInput>;
