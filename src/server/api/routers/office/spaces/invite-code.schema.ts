import { z } from "zod";

export const inviteCodeInput = z.object({ code: z.string().min(8).max(80) });
export type InviteCodeInput = z.infer<typeof inviteCodeInput>;

export const inviteIdInput = z.object({
  spaceId: z.string().min(1),
  inviteId: z.string().min(1),
});
