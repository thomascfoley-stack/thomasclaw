import { z } from "zod";

export const revokeAgentPassInput = z.object({
  passId: z.string().min(1),
});

export type RevokeAgentPassInput = z.infer<typeof revokeAgentPassInput>;
