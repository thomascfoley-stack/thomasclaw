import { z } from "zod";

export const getAgentReviewInput = z.object({
  conversationId: z.string().min(1),
});

export type GetAgentReviewInput = z.infer<typeof getAgentReviewInput>;
