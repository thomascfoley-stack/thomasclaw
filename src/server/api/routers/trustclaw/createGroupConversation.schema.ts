import { z } from "zod";

export const createGroupConversationInput = z.object({
  title: z.string().trim().min(1, "Give the group a name").max(100),
  memberIds: z
    .array(z.string().min(1))
    .min(2, "Pick at least two agents")
    .max(6, "A group holds up to six agents"),
});

export type CreateGroupConversationInput = z.infer<
  typeof createGroupConversationInput
>;
