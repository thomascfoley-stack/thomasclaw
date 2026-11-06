import { z } from "zod";
import { MAX_MEMORY_CHARS } from "~/server/api/routers/trustclaw/agent/tools/hydra-memory";

export const saveMemoryShape = {
  content: z
    .string()
    .trim()
    .min(1)
    .max(MAX_MEMORY_CHARS)
    .describe(
      "The fact to remember, written so it stands on its own later (who, what, when).",
    ),
  bucket: z
    .string()
    .max(80)
    .optional()
    .describe(
      "Memory bucket to save into (slug or name). Defaults to general; list_memory_buckets lists them.",
    ),
};

export const saveMemoryInput = z.object(saveMemoryShape);
export type SaveMemoryInput = z.infer<typeof saveMemoryInput>;
