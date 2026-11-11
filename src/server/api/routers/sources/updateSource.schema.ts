import { z } from "zod";
import {
  backfillDays,
  sourceExclusions,
} from "~/server/knowledge/sources/sources.schema";

export const updateSourceInput = z.object({
  sourceId: z.string().trim().min(1),
  backfillDays: backfillDays.optional(),
  exclusions: sourceExclusions.optional(),
  // Read everything again from the start of the window; indexed items
  // that haven't changed are skipped.
  restart: z.boolean().optional(),
});
export type UpdateSourceInput = z.infer<typeof updateSourceInput>;
