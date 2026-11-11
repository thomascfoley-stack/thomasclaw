import { z } from "zod";
import { ianaTimezone } from "./updateSettings.schema";

export const setAgentTeamSettingsInput = z.object({
  standup: z.boolean().optional(),
  review: z.boolean().optional(),
  // The browser's timezone: used only when a job is first created.
  timezone: ianaTimezone.optional(),
});

export type SetAgentTeamSettingsInput = z.infer<
  typeof setAgentTeamSettingsInput
>;
