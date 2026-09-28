import { z } from "zod";

export const setKnowledgeSourceSyncInput = z.object({
  id: z.string().min(1),
  syncDaily: z.boolean(),
});

export type SetKnowledgeSourceSyncInput = z.infer<
  typeof setKnowledgeSourceSyncInput
>;
