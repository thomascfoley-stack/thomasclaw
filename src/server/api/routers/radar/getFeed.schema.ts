import { z } from "zod";
import { RADAR_DEFAULT_WINDOW } from "~/server/radar/config";
import { radarWindowSchema } from "~/server/radar/types";

export const getFeedInput = z.object({
  window: radarWindowSchema.default(RADAR_DEFAULT_WINDOW),
  icpOnly: z.boolean().default(false),
  includeExcluded: z.boolean().default(false),
  companyId: z.string().optional(),
  competitorSlug: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(100).default(50),
});

export type GetFeedInput = z.infer<typeof getFeedInput>;
