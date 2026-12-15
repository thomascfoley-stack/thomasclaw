import { z } from "zod";
import { AGENT_COLOR_KEYS } from "./agent/agent-identity";
import { heartbeatIntervalSchema } from "./agent/heartbeat-schedule";
import { ianaTimezone } from "./updateSettings.schema";

export const agentFields = {
  name: z.string().trim().min(1, "Give the agent a name").max(60),
  role: z.string().trim().max(60),
  color: z.enum(AGENT_COLOR_KEYS),
  // "face:<key>", an owl's outfit ("tophat,monocle"), "blob:<shape>" or
  // "icon:<key>"; see parseAgentLook.
  look: z.string().max(120),
  instructions: z.string().trim().max(8000),
  // Wakes on a schedule to check its own work and flag what needs you.
  heartbeat: z.boolean(),
  // Every 1, 2, 3, 4, 6, 12 or 24 hours (HEARTBEAT_INTERVALS).
  heartbeatEveryHours: heartbeatIntervalSchema,
  // Weekdays 8 to 5 only, or around the clock.
  heartbeatWorkHours: z.boolean(),
};

export const createAgentInput = z.object({
  ...agentFields,
  memoryBucket: z.string().trim().min(1).max(120).optional(),
  // The browser's timezone: what the heartbeat's hours mean.
  timezone: ianaTimezone.optional(),
});

export type CreateAgentInput = z.infer<typeof createAgentInput>;
