import { z } from "zod";

export const getCronJobsInput = z.object({
  cursor: z.string().optional(),
  limit: z.number().min(1).max(100).default(20),
  // One job, to follow a run started from the page. An agent's heartbeat,
  // which the list leaves out, can be asked for this way too.
  jobId: z.string().min(1).optional(),
});

export type GetCronJobsInput = z.infer<typeof getCronJobsInput>;
