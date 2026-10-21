import { z } from "zod";

export const approveActionInput = z.object({
  actionId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  // The hash of the preview the user saw; refused when it no longer matches.
  previewHash: z.string().regex(/^[a-f0-9]{64}$/),
});

export type ApproveActionInput = z.infer<typeof approveActionInput>;
