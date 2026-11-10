import { z } from "zod";

export const askAgentSchema = z.object({
  agent: z
    .string()
    .min(1)
    .describe("The agent to ask: its name or id, as list_agents returns it"),
  message: z
    .string()
    .min(1)
    .max(8000)
    .describe(
      "What to ask, with all the context that agent needs. It does not see this chat.",
    ),
});

export type AskAgentInput = z.infer<typeof askAgentSchema>;
