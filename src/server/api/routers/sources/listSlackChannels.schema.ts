import { z } from "zod";

export const listSlackChannelsInput = z.object({
  connectedAccountId: z.string().trim().min(1).max(200),
});
export type ListSlackChannelsInput = z.infer<typeof listSlackChannelsInput>;
