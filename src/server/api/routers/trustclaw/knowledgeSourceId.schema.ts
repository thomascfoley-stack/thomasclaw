import { z } from "zod";

// Input for the per-source actions (delete, re-sync, download).
export const knowledgeSourceIdInput = z.object({ id: z.string().min(1) });

export type KnowledgeSourceIdInput = z.infer<typeof knowledgeSourceIdInput>;
