import { z } from "zod";

export const connectFeedInput = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give the feed a name")
    .max(60, "Keep the name under 60 characters"),
});

export type ConnectFeedInput = z.infer<typeof connectFeedInput>;
