import { z } from "zod";
import { sdrLaneSchema, sdrRunModeSchema } from "~/server/sdr/types";

// A manual run: a dry run reads everything and writes nothing; a live run
// works like a scheduled one, under the same caps, optionally with a smaller
// canary limit for the outbound lanes.
export const runLaneNowInput = z.object({
  lane: sdrLaneSchema,
  mode: sdrRunModeSchema,
  limitOverride: z.number().int().min(0).max(10).nullish(),
});

export type RunLaneNowInput = z.infer<typeof runLaneNowInput>;
