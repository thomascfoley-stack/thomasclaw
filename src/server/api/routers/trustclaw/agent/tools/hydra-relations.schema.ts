import { z } from "zod";

export const hydraRelationsSchema = z.object({
  sourceId: z
    .string()
    .optional()
    .describe(
      "Source ID (from a hydra_search result) to get the relationships of. Omit for database-wide relations.",
    ),
  type: z
    .enum(["knowledge", "memory"])
    .optional()
    .describe('Corpus to traverse: "knowledge" or "memory". Omit for both.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(500)
    .optional()
    .describe("Maximum relations to return (default 50, max 500)"),
});

export type HydraRelationsInput = z.infer<typeof hydraRelationsSchema>;
