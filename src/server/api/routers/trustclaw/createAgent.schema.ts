import { z } from "zod";
import { AGENT_COLOR_KEYS } from "./agent/agent-identity";
import { ianaTimezone } from "./updateSettings.schema";

export const agentFields = {
  name: z.string().trim().min(1, "Give the agent a name").max(60),
  role: z.string().trim().max(60),
  color: z.enum(AGENT_COLOR_KEYS),
  // An owl's outfit ("tophat,monocle") or "icon:<key>"; see parseAgentLook.
  look: z.string().max(120),
  instructions: z.string().trim().max(8000),
  // Wakes hourly on weekdays to check its own work and flag what needs you.
  heartbeat: z.boolean(),
};

export const createAgentInput = z.object({
  ...agentFields,
  memoryBucket: z.string().trim().min(1).max(120).optional(),
  // The browser's timezone: what "8 to 5" means for the heartbeat.
  timezone: ianaTimezone.optional(),
});

export type CreateAgentInput = z.infer<typeof createAgentInput>;
