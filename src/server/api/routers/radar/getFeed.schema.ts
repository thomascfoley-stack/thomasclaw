import { z } from "zod";
import { RADAR_DEFAULT_WINDOW } from "~/server/radar/config";
import { feedFilterSchema, radarWindowSchema } from "~/server/radar/types";

export const getFeedInput = z.object({
  window: radarWindowSchema.default(RADAR_DEFAULT_WINDOW),
  icpOnly: z.boolean().default(false),
  filter: feedFilterSchema.default("signals"),
  companyId: z.string().optional(),
  competitorSlug: z.string().optional(),
  categorySlug: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/)
    .optional(),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(100).default(50),
});

export type GetFeedInput = z.infer<typeof getFeedInput>;
