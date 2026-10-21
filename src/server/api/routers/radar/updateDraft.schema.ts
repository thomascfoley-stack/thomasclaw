import { z } from "zod";

// Edits the user made to a draft before approving it. The preview hash is
// recomputed and returned, so the approval still matches what they saw.
export const updateDraftInput = z.object({
  actionId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  to: z.string().email().max(200).nullable().optional(),
  subject: z.string().min(1).max(200).optional(),
  body: z.string().min(1).max(5000).optional(),
  text: z.string().min(1).max(3000).optional(),
});

export type UpdateDraftInput = z.infer<typeof updateDraftInput>;
