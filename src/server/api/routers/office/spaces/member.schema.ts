import { z } from "zod";

export const spaceMemberInput = z.object({
  spaceId: z.string().min(1),
  userId: z.string().min(1),
});

export type SpaceMemberInput = z.infer<typeof spaceMemberInput>;
