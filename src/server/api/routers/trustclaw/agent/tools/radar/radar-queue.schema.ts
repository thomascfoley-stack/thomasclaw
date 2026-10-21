import { z } from "zod";
import { radarWindowSchema } from "~/server/radar/types";

export const radarQueueSchema = z.object({
  window: radarWindowSchema
    .optional()
    .describe(
      'Activity window: "scan" (what the latest scan found), "7d" (default), "30d" or "all"',
    ),
  icpOnly: z
    .boolean()
    .optional()
    .describe("Only accounts that fit the ICP (fit 60+ or an ICP buyer engaged)"),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe("How many accounts to return, best first (default 20)"),
});

export type RadarQueueInput = z.infer<typeof radarQueueSchema>;
