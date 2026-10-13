import { z } from "zod";
import { radarWindowSchema } from "~/server/radar/types";

export const getSummaryInput = z.object({
  window: radarWindowSchema.default("24h"),
  icpOnly: z.boolean().default(false),
});

export type GetSummaryInput = z.infer<typeof getSummaryInput>;
