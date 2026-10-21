import { z } from "zod";
import { RADAR_DEFAULT_WINDOW } from "~/server/radar/config";
import { radarWindowSchema } from "~/server/radar/types";

export const getAccountInput = z.object({
  companyId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  window: radarWindowSchema.default(RADAR_DEFAULT_WINDOW),
});

export type GetAccountInput = z.infer<typeof getAccountInput>;
