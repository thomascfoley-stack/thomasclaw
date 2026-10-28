import { z } from "zod";

export const smokeBreakIdeasSchema = z.object({
  dayKey: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe(
      "Only the smoke break of this local date (YYYY-MM-DD); omit for the most recent ones",
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(10)
    .default(3)
    .describe("How many smoke breaks to return, newest first (default 3)"),
  includeTranscript: z
    .boolean()
    .default(false)
    .describe(
      "Also return the conversation the ideas came from, round by round (long)",
    ),
});

export type SmokeBreakIdeasInput = z.infer<typeof smokeBreakIdeasSchema>;
