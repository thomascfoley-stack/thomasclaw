import { z } from "zod";

export const setSpaceSettingsInput = z.object({
  spaceId: z.string().min(1),
  // Owner only: the nightly space smoke break.
  smokeBreakEnabled: z.boolean().optional(),
  // Per member: the morning email with the space's ideas.
  emailIdeas: z.boolean().optional(),
});

export type SetSpaceSettingsInput = z.infer<typeof setSpaceSettingsInput>;
