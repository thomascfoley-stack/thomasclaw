import { z } from "zod";

export const radarCompetitorsSchema = z.object({
  includePaused: z
    .boolean()
    .default(false)
    .describe("Also list paused competitors (not scanned)"),
});

export type RadarCompetitorsInput = z.infer<typeof radarCompetitorsSchema>;
