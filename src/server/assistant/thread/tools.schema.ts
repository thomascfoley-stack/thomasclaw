import { z } from "zod";

export const assistantBriefToolInput = z.object({});
export type AssistantBriefToolInput = z.infer<typeof assistantBriefToolInput>;

export const assistantSourcesToolInput = z.object({
  // ISO timestamp; only items that occurred at or after it are listed.
  since: z.string().datetime({ offset: true }).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
export type AssistantSourcesToolInput = z.infer<
  typeof assistantSourcesToolInput
>;
