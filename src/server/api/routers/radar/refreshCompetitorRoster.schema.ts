import { z } from "zod";

export const refreshCompetitorRosterInput = z.object({
  competitorId: z.string().min(1),
});

export type RefreshCompetitorRosterInput = z.infer<
  typeof refreshCompetitorRosterInput
>;
