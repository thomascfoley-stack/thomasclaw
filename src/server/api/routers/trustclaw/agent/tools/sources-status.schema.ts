import { z } from "zod";

export const sourcesStatusToolInput = z.object({
  // ISO timestamp; only items that occurred at or after it are listed.
  since: z.string().datetime({ offset: true }).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
export type SourcesStatusToolInput = z.infer<typeof sourcesStatusToolInput>;
