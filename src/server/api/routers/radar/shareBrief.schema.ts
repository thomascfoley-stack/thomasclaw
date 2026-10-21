import { z } from "zod";
import { RADAR_DEFAULT_WINDOW } from "~/server/radar/config";
import { radarWindowSchema } from "~/server/radar/types";

export const shareBriefInput = z.object({
  window: radarWindowSchema.default(RADAR_DEFAULT_WINDOW),
  icpOnly: z.boolean().default(false),
  destination: z.enum(["markdown", "slack"]),
});

export type ShareBriefInput = z.infer<typeof shareBriefInput>;
