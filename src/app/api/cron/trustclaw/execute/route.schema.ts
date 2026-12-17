import { z } from "zod";

// A claimed job waiting for the run ahead of it on the same account.
export const queuedCronJob = z.object({
  jobId: z.string(),
  scheduledFor: z.string().datetime().optional(),
});

export const executeJobInput = z.object({
  jobId: z.string(),
  invocationId: z.string(),
  trigger: z.enum(["schedule", "manual"]).default("schedule"),
  nowOverride: z.string().datetime().optional(),
  // The occurrence a scheduled claim was for (it can be later today).
  scheduledFor: z.string().datetime().optional(),
  // The account's other claimed jobs, started one by one after this run.
  queue: z.array(queuedCronJob).default([]),
  // How many self-calls in a row led to this one.
  calls: z.number().int().min(1).default(1),
});

export type ExecuteJobInput = z.infer<typeof executeJobInput>;

// Payload handed to the standalone worker queue - everything the worker needs
// to run one job without re-querying at dispatch time.
export const cronWorkerPayload = z.object({
  jobId: z.string(),
  invocationId: z.string(),
  trigger: z.enum(["schedule", "manual"]).optional(),
  nowOverride: z.string().datetime().optional(),
  scheduledFor: z.string().datetime().optional(),
  queue: z.array(queuedCronJob).optional(),
});

export type CronWorkerPayload = z.infer<typeof cronWorkerPayload>;
