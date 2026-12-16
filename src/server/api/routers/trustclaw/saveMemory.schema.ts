import { z } from "zod";

export const saveMemoryInput = z.object({
  content: z.string().trim().min(1).max(8000),
  bucket: z.string().trim().min(1).max(120).optional(),
  // The id of one that was forgotten, to put it back as it was.
  id: z.string().min(1).max(500).optional(),
});

export type SaveMemoryInput = z.infer<typeof saveMemoryInput>;
