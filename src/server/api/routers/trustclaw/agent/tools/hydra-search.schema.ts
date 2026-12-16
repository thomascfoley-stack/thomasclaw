import { z } from "zod";

export const hydraSearchSchema = z.object({
  query: z
    .string()
    .min(1)
    .describe(
      "Natural-language question or search text to run against memory and knowledge",
    ),
  type: z
    .enum(["knowledge", "memory", "all"])
    .optional()
    .describe(
      'What to search: "knowledge" (files, links, app content and earlier chats), "memory" (saved memories), or "all" (default)',
    ),
  maxResults: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe("Maximum chunks to return (default 8, max 50)"),
});

export type HydraSearchInput = z.infer<typeof hydraSearchSchema>;
