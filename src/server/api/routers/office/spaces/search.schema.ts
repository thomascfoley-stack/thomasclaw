import { z } from "zod";

export const searchSpaceInput = z.object({
  spaceId: z.string().min(1),
  query: z.string().trim().min(1).max(500),
});

export type SearchSpaceInput = z.infer<typeof searchSpaceInput>;
