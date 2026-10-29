import { z } from "zod";

export const createAgentPassInput = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name the agent")
    .max(60, "Keep the name under 60 characters"),
});

export type CreateAgentPassInput = z.infer<typeof createAgentPassInput>;
