import { z } from "zod";

export const restoreRepInput = z.object({
  repId: z.string().min(1),
});

export type RestoreRepInput = z.infer<typeof restoreRepInput>;
