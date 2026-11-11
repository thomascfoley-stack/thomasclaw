import { z } from "zod";
import { agentFields } from "./createAgent.schema";
import { ianaTimezone } from "./updateSettings.schema";

export const updateAgentInput = z.object({
  id: z.string().min(1),
  ...agentFields,
  timezone: ianaTimezone.optional(),
});

export type UpdateAgentInput = z.infer<typeof updateAgentInput>;
