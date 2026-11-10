import { z } from "zod";

export const saveMemoryInput = z.object({
  content: z.string().trim().min(1).max(8000),
  bucket: z.string().trim().min(1).max(120).optional(),
});

export type SaveMemoryInput = z.infer<typeof saveMemoryInput>;
