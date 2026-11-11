import { z } from "zod";

export const reorderAgentsInput = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200),
});

export type ReorderAgentsInput = z.infer<typeof reorderAgentsInput>;
