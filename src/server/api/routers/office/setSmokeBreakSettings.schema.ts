import { z } from "zod";

export const setSmokeBreakSettingsInput = z.object({
  enabled: z.boolean().optional(),
  email: z.boolean().optional(),
});

export type SetSmokeBreakSettingsInput = z.infer<
  typeof setSmokeBreakSettingsInput
>;
