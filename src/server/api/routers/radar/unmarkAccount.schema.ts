import { z } from "zod";

export const unmarkAccountInput = z.object({
  companyId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
});

export type UnmarkAccountInput = z.infer<typeof unmarkAccountInput>;
