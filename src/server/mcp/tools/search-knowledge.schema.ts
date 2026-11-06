import { z } from "zod";

export const searchKnowledgeShape = {
  query: z
    .string()
    .trim()
    .min(1)
    .max(2_000)
    .describe("What to look for, in plain words."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(25)
    .optional()
    .describe("How many passages to return (default 8)."),
  include_memories: z
    .boolean()
    .optional()
    .describe("Also search saved memories, not only synced knowledge (default false)."),
};

export const searchKnowledgeInput = z.object(searchKnowledgeShape);
export type SearchKnowledgeInput = z.infer<typeof searchKnowledgeInput>;
