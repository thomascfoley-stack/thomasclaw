import { z } from "zod";

export const inviteToSpaceInput = z.object({
  spaceId: z.string().min(1),
  email: z.string().trim().email("Enter their email address"),
});

export type InviteToSpaceInput = z.infer<typeof inviteToSpaceInput>;
