import { z } from "zod";

export const memoryDeleteSchema = z.object({
  id: z
    .string()
    .min(1)
    .describe("The id of the memory to forget, as returned by memory_search"),
  content: z
    .string()
    .describe("The text of that memory, as memory_search returned it"),
  category: z
    .string()
    .optional()
    .describe("The bucket that memory was in, as memory_search returned it"),
});

export type MemoryDeleteInput = z.infer<typeof memoryDeleteSchema>;
