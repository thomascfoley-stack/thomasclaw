import { z } from "zod";
import { LAB_QUERY_MAX } from "~/server/lab/limits";

export const runLabComparisonInput = z.object({
  query: z
    .string()
    .trim()
    .min(3, "Ask a question")
    .max(LAB_QUERY_MAX, `Keep it under ${LAB_QUERY_MAX} characters`),
  scope: z.enum(["personal", "company"]),
});
export type RunLabComparisonInput = z.infer<typeof runLabComparisonInput>;
