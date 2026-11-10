import { z } from "zod";

export const setConversationAgentInput = z.object({
  id: z.string().min(1),
  // A personality id, or null for no personality in this chat.
  personalityId: z.string().min(1).nullable().optional(),
  memoryBucket: z.string().trim().min(1).max(120).optional(),
});

export type SetConversationAgentInput = z.infer<
  typeof setConversationAgentInput
>;
