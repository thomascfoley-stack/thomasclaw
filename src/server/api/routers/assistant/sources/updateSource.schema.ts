import { z } from "zod";
import {
  backfillDays,
  sourceExclusions,
} from "~/server/assistant/sources/sources.schema";

export const updateSourceInput = z.object({
  sourceId: z.string().trim().min(1),
  backfillDays: backfillDays.optional(),
  exclusions: sourceExclusions.optional(),
});
export type UpdateSourceInput = z.infer<typeof updateSourceInput>;
