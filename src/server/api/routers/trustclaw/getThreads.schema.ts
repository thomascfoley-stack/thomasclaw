import { z } from "zod";

export const getThreadsInput = z.object({
  conversationId: z.string().min(1),
});

export type GetThreadsInput = z.infer<typeof getThreadsInput>;
