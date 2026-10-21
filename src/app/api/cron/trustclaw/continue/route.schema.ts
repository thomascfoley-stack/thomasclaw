import { z } from "zod";
import { MAX_RUN_SEGMENTS } from "~/server/api/routers/trustclaw/agent/run-segments";

export const cronContinueInput = z.object({
  jobId: z.string(),
  // Fencing token - the chain's invocation, unchanged across segments.
  invocationId: z.string(),
  runId: z.string(),
  conversationId: z.string(),
  // The handing-off segment's lock stamp - only that segment can pass the run
  // on.
  lockedAt: z.string().datetime().nullable(),
  // The run's start (its lastRunAt), carried across segments.
  now: z.string().datetime(),
  segment: z.number().int().min(2).max(MAX_RUN_SEGMENTS),
});

export type CronContinueInput = z.infer<typeof cronContinueInput>;
