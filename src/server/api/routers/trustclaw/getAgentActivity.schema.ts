import { z } from "zod";

export const getAgentActivityInput = z.object({
  conversationId: z.string().min(1),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(50).default(20),
});

export type GetAgentActivityInput = z.infer<typeof getAgentActivityInput>;
