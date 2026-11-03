import { z } from "zod";
import { sdrLaneSchema } from "~/server/sdr/types";

export const getRunsInput = z.object({
  lane: sdrLaneSchema.optional(),
  limit: z.number().int().min(1).max(100).default(30),
  cursor: z.string().max(64).nullish(),
});

export type GetRunsInput = z.infer<typeof getRunsInput>;
