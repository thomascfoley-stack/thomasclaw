import { z } from "zod";

export const shareAccountToSlackInput = z.object({
  companyId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
});

export type ShareAccountToSlackInput = z.infer<typeof shareAccountToSlackInput>;
