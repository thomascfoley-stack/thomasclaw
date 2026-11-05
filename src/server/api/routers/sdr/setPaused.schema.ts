import { z } from "zod";
import { sdrLaneSchema } from "~/server/sdr/types";

// lane omitted = the whole SDR.
export const setPausedInput = z.object({
  lane: sdrLaneSchema.optional(),
  paused: z.boolean(),
});

export type SetPausedInput = z.infer<typeof setPausedInput>;
