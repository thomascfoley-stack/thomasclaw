import { z } from "zod";
import { sourceKind } from "~/server/knowledge/sources/kinds";
import {
  backfillDays,
  emptyExclusions,
  sourceExclusions,
} from "~/server/knowledge/sources/sources.schema";

export const enableSourceInput = z.object({
  connectedAccountId: z.string().trim().min(1).max(200),
  kind: sourceKind,
  backfillDays: backfillDays.default(7),
  exclusions: sourceExclusions.default(emptyExclusions),
});
export type EnableSourceInput = z.infer<typeof enableSourceInput>;

export const enableSourceOutput = z.object({ sourceId: z.string() });
export type EnableSourceOutput = z.infer<typeof enableSourceOutput>;
