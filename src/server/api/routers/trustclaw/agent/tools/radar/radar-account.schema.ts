import { z } from "zod";
import { radarWindowSchema } from "~/server/radar/types";

export const radarAccountSchema = z.object({
  companyId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .describe("The Radar account id (companyId from radar_queue)"),
  window: radarWindowSchema
    .optional()
    .describe('Activity window for the timeline: "scan", "7d", "30d" (default) or "all"'),
});

export type RadarAccountInput = z.infer<typeof radarAccountSchema>;
