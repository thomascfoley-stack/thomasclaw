import { z } from "zod";
import { RADAR_DEFAULT_WINDOW } from "~/server/radar/config";
import { radarWindowSchema } from "~/server/radar/types";

export const getSummaryInput = z.object({
  window: radarWindowSchema.default(RADAR_DEFAULT_WINDOW),
  icpOnly: z.boolean().default(false),
});

export type GetSummaryInput = z.infer<typeof getSummaryInput>;
