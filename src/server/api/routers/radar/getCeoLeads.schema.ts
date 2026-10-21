import { z } from "zod";
import { RADAR_DEFAULT_WINDOW } from "~/server/radar/config";
import { radarWindowSchema } from "~/server/radar/types";

// Same window and ICP filters as getSummary, so the CEO leads agree with the
// tiles (docs/radar-redesign-plan.md 2.3).
export const getCeoLeadsInput = z.object({
  window: radarWindowSchema.default(RADAR_DEFAULT_WINDOW),
  icpOnly: z.boolean().default(false),
  includeExpired: z.boolean().default(false),
  limit: z.number().int().min(1).max(100).default(20),
});

export type GetCeoLeadsInput = z.infer<typeof getCeoLeadsInput>;
