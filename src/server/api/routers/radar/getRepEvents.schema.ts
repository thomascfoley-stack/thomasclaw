import { z } from "zod";

export const getRepEventsInput = z.object({
  repId: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(100).default(50),
});

export type GetRepEventsInput = z.infer<typeof getRepEventsInput>;
