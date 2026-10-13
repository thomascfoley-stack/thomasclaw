import { z } from "zod";

export const getCeoLeadsInput = z.object({
  includeExpired: z.boolean().default(false),
  limit: z.number().int().min(1).max(100).default(20),
});

export type GetCeoLeadsInput = z.infer<typeof getCeoLeadsInput>;
