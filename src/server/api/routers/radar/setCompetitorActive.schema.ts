import { z } from "zod";

export const setCompetitorActiveInput = z.object({
  competitorId: z.string().min(1),
  active: z.boolean(),
});

export type SetCompetitorActiveInput = z.infer<typeof setCompetitorActiveInput>;
