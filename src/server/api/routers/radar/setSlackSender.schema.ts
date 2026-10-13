import { z } from "zod";

export const setSlackSenderInput = z.object({
  enabled: z.boolean(),
});

export type SetSlackSenderInput = z.infer<typeof setSlackSenderInput>;
