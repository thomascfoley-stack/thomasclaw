import { z } from "zod";

export const excludeRepInput = z.object({
  repId: z.string().min(1),
  reason: z.string().max(200).optional(),
});

export type ExcludeRepInput = z.infer<typeof excludeRepInput>;
