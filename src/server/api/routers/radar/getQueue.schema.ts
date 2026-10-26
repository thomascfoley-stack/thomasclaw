import { z } from "zod";
import { RADAR_DEFAULT_WINDOW } from "~/server/radar/config";
import { radarWindowSchema, triageBandSchema } from "~/server/radar/types";

export const getQueueInput = z.object({
  window: radarWindowSchema.default(RADAR_DEFAULT_WINDOW),
  icpOnly: z.boolean().default(false),
  competitorSlug: z
    .string()
    .regex(/^[a-z0-9-]{1,32}$/)
    .optional(),
  categorySlug: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/)
    .optional(),
  band: triageBandSchema.optional(),
  limit: z.number().int().min(1).max(500).default(300),
});

export type GetQueueInput = z.infer<typeof getQueueInput>;
