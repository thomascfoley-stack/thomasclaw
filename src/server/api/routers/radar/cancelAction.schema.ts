import { z } from "zod";

export const cancelActionInput = z.object({
  actionId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
});

export type CancelActionInput = z.infer<typeof cancelActionInput>;
