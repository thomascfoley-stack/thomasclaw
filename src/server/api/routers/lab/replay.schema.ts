import { z } from "zod";

export const replayLabComparisonInput = z.object({
  id: z.string().min(1).max(100),
});
export type ReplayLabComparisonInput = z.infer<typeof replayLabComparisonInput>;
