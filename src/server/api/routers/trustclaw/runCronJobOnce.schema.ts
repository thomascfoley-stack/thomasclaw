import { z } from "zod";

export const runCronJobOnceInput = z.object({
  jobId: z.string().min(1),
});

export type RunCronJobOnceInput = z.infer<typeof runCronJobOnceInput>;
