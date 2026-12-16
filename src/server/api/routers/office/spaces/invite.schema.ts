import { z } from "zod";

export const MAX_PEOPLE_PER_LINK = 20;

export const inviteToSpaceInput = z.object({
  spaceId: z.string().min(1),
  maxUses: z
    .number({ invalid_type_error: "Enter how many people it is for" })
    .int("Enter a whole number")
    .min(1, "A link is for at least one person")
    .max(
      MAX_PEOPLE_PER_LINK,
      `A link is for at most ${MAX_PEOPLE_PER_LINK} people`,
    ),
});

export type InviteToSpaceInput = z.infer<typeof inviteToSpaceInput>;
