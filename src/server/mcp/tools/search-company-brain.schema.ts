import { z } from "zod";

export const searchCompanyBrainShape = {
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
};

export const searchCompanyBrainInput = z.object(searchCompanyBrainShape);
export type SearchCompanyBrainInput = z.infer<typeof searchCompanyBrainInput>;
