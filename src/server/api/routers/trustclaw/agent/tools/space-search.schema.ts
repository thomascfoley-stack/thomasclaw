import { z } from "zod";

export const spaceSearchSchema = z.object({
  query: z
    .string()
    .min(1)
    .describe("What to look for in the space's shared memory"),
  space: z
    .string()
    .optional()
    .describe(
      "The space's name, when the user is in more than one. Omit to search every space they're in.",
    ),
  maxResults: z
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .describe("Maximum hits per space (default 6, max 20)"),
});

export type SpaceSearchInput = z.infer<typeof spaceSearchSchema>;
