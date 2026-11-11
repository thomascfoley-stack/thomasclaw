import { z } from "zod";

export const getAgentProfileInput = z.object({
  conversationId: z.string().min(1),
});

export type GetAgentProfileInput = z.infer<typeof getAgentProfileInput>;
