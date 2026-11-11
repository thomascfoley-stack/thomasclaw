import { z } from "zod";
import { agentFields } from "./createAgent.schema";
import { ianaTimezone } from "./updateSettings.schema";

export const updateAgentInput = z.object({
  id: z.string().min(1),
  ...agentFields,
  timezone: ianaTimezone.optional(),
  // Accepting one of the agent's suggested edits: instructions must be the
  // current instructions with exactly that edit applied.
  proposalId: z.string().min(1).optional(),
});

export type UpdateAgentInput = z.infer<typeof updateAgentInput>;
