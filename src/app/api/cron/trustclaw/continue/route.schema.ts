import { z } from "zod";
import { MAX_RUN_SEGMENTS } from "~/server/api/routers/trustclaw/agent/run-segments";
import { queuedCronJob } from "../execute/route.schema";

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
  scheduledFor: z.string().datetime().optional(),
  queue: z.array(queuedCronJob).default([]),
  // How many self-calls in a row led to this one.
  calls: z.number().int().min(1).optional(),
});

export type CronContinueInput = z.infer<typeof cronContinueInput>;
