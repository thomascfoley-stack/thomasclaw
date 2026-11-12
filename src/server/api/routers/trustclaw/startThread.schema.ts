import { z } from "zod";

export const startThreadInput = z.object({
  // The chat the thread hangs off.
  conversationId: z.string().min(1),
  // The message it replies to; omitted for a thread started from the composer.
  messageId: z.string().min(1).optional(),
  title: z.string().trim().max(100).optional(),
});

export type StartThreadInput = z.infer<typeof startThreadInput>;
